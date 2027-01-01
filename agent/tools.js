const Joi = require("joi");
const os = require("node:os");
const settings = require("../config/agent");
const memory = require("../services/MemoryService");
const { calculate } = require("./calculator");
const { AppError } = require("../utils/errors");

const text = Joi.string().trim().required();
const empty = Joi.object({}).required();
const tools = new Map();

function register(
  name,
  description,
  permission,
  input,
  output,
  handler,
  available = () => true,
) {
  if (tools.has(name)) throw new Error("Duplicate tool: " + name);
  tools.set(name, {
    description,
    permission,
    input: input.required(),
    output: output.required(),
    handler,
    available,
    timeout: settings.toolMs,
  });
}

register(
  "calculator",
  "Running calculation",
  "local",
  Joi.object({ expression: text.max(200) }),
  text,
  ({ expression }) => calculate(expression),
);
register("clock", "Reading local date and time", "local", empty, text, () =>
  new Date().toString(),
);
register("system", "Reading system information", "local", empty, text, () => {
  const gb = (bytes) => (bytes / 1024 ** 3).toFixed(1);
  return [
    os.platform(),
    os.arch(),
    os.cpus().length + " logical CPUs",
    gb(os.freemem()) + " GB free of " + gb(os.totalmem()) + " GB RAM",
  ].join(", ");
});
register(
  "memory",
  "Retrieving relevant memories",
  "memory",
  Joi.object({ question: text }),
  Joi.array().items(Joi.string()),
  ({ question }) => memory.relevant(question),
);
register(
  "file",
  "Reading selected text",
  "attachment",
  empty,
  text,
  (_, scope) => {
    // No model-provided filesystem paths. Only the explicitly attached text is available.
    const { content } = scope.attachment;
    if (
      Buffer.byteLength(content) > settings.maxFileBytes ||
      content.includes("\0")
    )
      throw new AppError("Choose a smaller plain-text file.", 400);
    return content;
  },
  (scope) => Boolean(scope.attachment),
);

const results = Joi.array().items(
  Joi.object({ url: text, title: Joi.string().allow("") }),
);
const page = Joi.object({
  title: text,
  url: text,
  published: Joi.string().allow(null),
  text,
});
register(
  "search",
  "Searching the web",
  "web",
  Joi.object({ query: text.max(settings.maxQuery) }),
  results,
  ({ query }, scope, signal) => scope.web.search(query, signal),
  (scope) => Boolean(scope.web?.available),
);
register(
  "reader",
  "Reading sources",
  "web",
  Joi.object({ url: text.max(2048) }),
  page,
  ({ url }, scope, signal) => scope.web.read(url, signal),
  (scope) => Boolean(scope.web?.available),
);

/** Bind permissions and deadlines to one request. Tool input cannot expand them. */
function createRunner(scope) {
  let calls = 0;
  return async function run(name, input) {
    const tool = tools.get(name);
    if (
      !tool ||
      !scope.permissions.includes(tool.permission) ||
      !tool.available(scope)
    )
      throw new AppError("This tool is unavailable or needs permission.", 403);
    const parsed = tool.input.validate(input, { convert: false });
    if (parsed.error) throw new AppError("Invalid tool input for " + name, 400);
    if (++calls > settings.maxCalls)
      throw new AppError("Tool call limit reached.", 429);
    const signal = AbortSignal.any([
      scope.signal,
      AbortSignal.timeout(tool.timeout),
    ]);
    signal.throwIfAborted();
    scope.activity(tool.description);
    let rejectOnAbort;
    const cancelled = new Promise((_, reject) => {
      rejectOnAbort = () => reject(signal.reason);
      signal.addEventListener("abort", rejectOnAbort, { once: true });
    });
    try {
      const result = await Promise.race([
        tool.handler(parsed.value, scope, signal),
        cancelled,
      ]);
      const checked = tool.output.validate(result);
      if (checked.error)
        throw new AppError("Invalid tool output from " + name, 502);
      return checked.value;
    } catch (error) {
      if (scope.signal.aborted) throw scope.signal.reason;
      if (error instanceof AppError) throw error;
      throw new AppError(
        tool.description + (signal.aborted ? " timed out." : " failed."),
        502,
      );
    } finally {
      signal.removeEventListener("abort", rejectOnAbort);
    }
  };
}
module.exports = { createRunner };
