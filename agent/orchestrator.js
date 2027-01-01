const settings = require("../config/agent");
const { getCapabilities } = require("./models");
const { plan, classify } = require("./planner");
const { createRunner } = require("./tools");
const { web, research } = require("../research/research");
const memory = require("../services/MemoryService");
const context = require("../services/ContextManager");
const send = require("../utils/sendToOllama");
const { AppError } = require("../utils/errors");

function respond(emit, reply, sources = []) {
  emit(reply);
  return { sources };
}

async function runResearch(question, deep, scope, emit) {
  if (!scope.permissions.includes("web"))
    return respond(
      emit,
      "Local only is on. I can't check current online sources in this mode.",
    );
  if (!scope.web.available)
    return respond(
      emit,
      "Web search isn't configured. I can't verify that online. Set SEARXNG_URL or configure a search provider in the backend.",
    );
  const signal = AbortSignal.any([
    scope.signal,
    AbortSignal.timeout(settings.researchMs),
  ]);
  const run = createRunner({ ...scope, signal });
  try {
    const result = await research(question, deep, {
      run,
      signal,
      activity: scope.activity,
    });
    signal.throwIfAborted();
    scope.activity("Preparing response");
    return respond(emit, result.reply, result.sources);
  } catch (error) {
    scope.signal.throwIfAborted();
    if (!signal.aborted) throw error;
    return respond(emit, "Research timed out before I could verify an answer.");
  }
}

async function localFacts(route, run) {
  const answers = [];
  for (const name of route.localTools) {
    if (name === "calculator") {
      const result = await run(name, { expression: route.expression });
      answers.push(route.expression + " = " + result);
    } else answers.push(await run(name, {}));
  }
  return answers.join("\n");
}

/**
 * Execute one authorized turn. Only this layer chooses tools. The client and the
 * model cannot register handlers or escalate read permissions.
 * @param {object} request Persisted chat and user, transient attachment and stream callbacks.
 * @returns {Promise<object>} Usage and verified citations for persistence.
 */
async function generate({
  chat,
  user,
  signal,
  emit,
  activity = () => {},
  mode = "auto",
  attachment,
}) {
  const question = user.content;
  activity("Understanding your request");
  signal.throwIfAborted();
  if (memory.parseCommand(question)) {
    activity("Checking personal memory");
    return respond(emit, await memory.command(question));
  }
  if (!settings.localEndpoint || /(:cloud|-cloud)/i.test(chat.model))
    return respond(
      emit,
      "This setup only authorizes local models. Select an installed local Ollama model.",
    );
  const permissions = ["local", "memory"];
  if (attachment) permissions.push("attachment");
  if (mode !== "local" && !attachment) permissions.push("web");
  const scope = { signal, permissions, attachment, web, activity };
  const run = createRunner(scope);

  // Probe lazily so model-free tasks still work while Ollama is offline.
  let profile;
  async function inspect() {
    if (!profile) {
      try {
        profile = await getCapabilities(
          chat.model,
          AbortSignal.any([signal, AbortSignal.timeout(settings.toolMs)]),
        );
      } catch {
        signal.throwIfAborted();
        throw new AppError(
          "I couldn't reach the local model. Check Ollama.",
          502,
        );
      }
    }
    if (!profile.local)
      throw new AppError("Remote inference is disabled.", 403);
    return profile;
  }
  const route = await plan(
    { question, mode, attachment, model: chat.model, signal },
    async (input) => classify(input, chat.model, await inspect(), signal),
  );
  if (route.intent === "computer")
    return respond(
      emit,
      "Nothing was changed. I need an authorized computer tool and your explicit confirmation. Can you confirm the exact action and target? I can only help you review the steps here.",
    );
  if (route.intent === "private")
    return respond(
      emit,
      "I kept this local. Please ask a short public question without private details so I can verify it.",
    );
  if (["research", "deep"].includes(route.intent))
    return runResearch(question, route.intent === "deep", scope, emit);
  if (route.intent === "localTools")
    return respond(emit, await localFacts(route, run));
  if (route.intent === "file" && !attachment)
    return respond(
      emit,
      "Attach the text file you want me to inspect. I can't open a path on your computer.",
    );
  const model = await inspect();
  const notes = await run("memory", { question });
  const task = ["coding", "file"].includes(route.intent)
    ? "Diagnose from supplied code. Ask for missing errors. Never say you ran the code."
    : "";
  const file = attachment ? await run("file", {}) : null;
  activity("Preparing response");
  const messages = await context.build(chat, user, {
    notes,
    task,
    contextWindow: model.contextWindow,
    file,
  });
  return send(messages, emit, {
    signal,
    model: chat.model,
    contextWindow: model.contextWindow,
  });
}
module.exports = { generate, runResearch };
