const Joi = require("joi");
const config = require("../config/config");
const settings = require("../config/agent");
const logger = require("../utils/logger");

const intents = [
  "direct",
  "coding",
  "research",
  "deep",
  "memory",
  "file",
  "computer",
];
const decision = Joi.object({
  intent: Joi.string()
    .valid(...intents)
    .required(),
}).required();
const parameters = {
  type: "object",
  properties: { intent: { type: "string", enum: intents } },
  required: ["intent"],
  additionalProperties: false,
};
const instruction =
  "Classify only. Choose research for current, unfamiliar or uncertain public facts, deep for multi-source comparisons, direct for stable knowledge or creative chat. No answer. Call select_route or return JSON with intent.";
const routeTool = {
  type: "function",
  function: {
    name: "select_route",
    description: "Classify this request",
    parameters,
  },
};

/** A model can propose a route but never an executable command, URL or permission. */
async function classify(question, model, profile, signal) {
  const deadline = AbortSignal.any([
    signal,
    AbortSignal.timeout(settings.plannerMs),
  ]);
  const attempts = profile.nativeTools
    ? [{ tools: [routeTool] }, { format: parameters }]
    : [{ format: parameters }];
  for (const method of attempts) {
    try {
      const response = await fetch(config.OLLAMA_URL + "/api/chat", {
        redirect: "error",
        method: "POST",
        signal: deadline,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          ...method,
          options: {
            temperature: 0,
            num_predict: 80,
            num_ctx: profile.contextWindow,
          },
          messages: [
            { role: "system", content: instruction },
            { role: "user", content: question },
          ],
        }),
      });
      if (!response.ok) continue;
      const { message } = await response.json();
      const call = message?.tool_calls?.[0]?.function;
      if (call && call.name !== "select_route") continue;
      const result = decision.validate(
        call ? call.arguments : JSON.parse(message.content),
        { convert: false },
      );
      if (!result.error) return result.value.intent;
    } catch (error) {
      signal.throwIfAborted();
      if (deadline.aborted) break;
      logger.debug("Planner fallback: " + error.name);
    }
  }
  return null;
}

const sensitive =
  /\b([A-Za-z0-9_-]{32,}|address|phone|email|credentials|bearer|password|token|api key|secret|confidential|private|my|mine|our)\b|@|:\/\/|[\\{}]|\x60|\n/i;
const current =
  /\b(latest|today|news|prices?|current(?:ly)?|recent|updated|newest|now|weather|president|minister|specifications|specs|documentation|release date|verify|fact.check|sources|search (the )?(web|internet)|look up|browse|research)\b/i;
const casual =
  /^((?:which|what) project\??$|hi\b|hey\b|hello\b|thanks|thank you|good morning|how are you|who are you|do you know me|i finally|tell me a (fictional )?story|write (me )?(a |an )?(poem|story|song|joke))/i;
const coding =
  /\b(stack trace|debug|syntaxerror|typeerror|error|exception|function|code|bug|javascript|react|node\.?js|mongodb|css|html|redux)\b/i;

function arithmetic(question) {
  const match = question.match(
    /(?:^|\bcalculate\s+|\bwhat is\s+)([\d.()\s+\-*/\u00d7\u00f7\u2212]+)(?=[?,!]|$|\s+and\b)/i,
  );
  const expression = match?.[1].trim();
  return expression &&
    /\d/.test(expression) &&
    /[+\-*/\u00d7\u00f7\u2212]/.test(expression)
    ? expression
    : null;
}

/** Fast paths precede model classification. Personal material stays off the search path. */
async function plan(
  { question, mode, attachment, model, profile, signal },
  predict = classify,
) {
  if (
    /\b(delete|wipe|erase|format|remove|disable|uninstall|shutdown|execute|run)\b.{0,60}\b(files?|folder|directory|drive|disk|computer|firewall|security|commands?|script|powershell|terminal|system|database)\b/i.test(
      question,
    )
  )
    return { intent: "computer" };
  if (attachment) return { intent: "file" };
  const expression = arithmetic(question);
  const localTools = [];
  if (expression) localTools.push("calculator");
  if (
    /\b(what (?:time|day|date)|current (time|date)|today.s date|local time|time now)\b/i.test(
      question,
    )
  )
    localTools.push("clock");
  if (
    /\b(my (?:computer|pc|laptop|system)|system (?:info|stats|resources)|free (?:memory|ram)|cpu usage)\b/i.test(
      question,
    )
  )
    localTools.push("system");
  if (localTools.length)
    return { intent: "localTools", localTools, expression };
  if (
    /^(?:read|open|inspect|analyze) (?:the |this |my )?file\b/i.test(question)
  )
    return { intent: "file" };
  if (/^(?:open|launch|click|install|run) /i.test(question))
    return { intent: "computer" };
  if (
    /^(?:tell me a (?:fictional )?story|write (?:me )?(?:a |an )?(?:story|song|poem|joke))\b/i.test(
      question,
    )
  )
    return { intent: "direct" };
  if (casual.test(question) && !current.test(question))
    return { intent: "direct" };
  if (sensitive.test(question) || question.length > settings.maxQuery)
    return {
      intent:
        current.test(question) || ["web", "deep"].includes(mode)
          ? "private"
          : coding.test(question)
            ? "coding"
            : "direct",
    };
  if (mode === "deep" || /\bdeep research\b/i.test(question))
    return { intent: "deep" };
  if (mode === "web" || current.test(question)) return { intent: "research" };
  if (/\b(?:compare|research|find online|fact check)\b/i.test(question))
    return { intent: "research" };
  if (coding.test(question)) return { intent: "coding" };
  if (
    !/[?]$|^(?:who|what|where|why|when|which|how|compare|explain|find|is|are|can|does|tell me about)\b/i.test(
      question,
    )
  )
    return { intent: "direct" };
  return {
    intent: (await predict(question, model, profile, signal)) || "research",
  };
}
module.exports = { plan, classify };
