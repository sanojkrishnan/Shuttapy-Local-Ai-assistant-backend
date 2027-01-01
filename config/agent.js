const Joi = require("joi");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const config = require("./config");

// Prefer the owner's original file. Never copy its private profile into the repository.
const localFile = join(__dirname, "../Shuttapy.Modelfile");
const installedFile = "D:/Ollama/Shuttapy.Modelfile";
const defaultFile = existsSync(localFile)
  ? localFile
  : process.platform === "win32" && existsSync(installedFile)
    ? installedFile
    : "";
const integer = (min, max, value) =>
  Joi.number().integer().min(min).max(max).default(value);
const optional = Joi.string().trim().allow("").default("");
const { value, error } = Joi.object({
  SHUTTAPY_MODELFILE: Joi.string().trim().allow("").default(defaultFile),
  SEARXNG_URL: Joi.string()
    .uri({ scheme: ["http", "https"] })
    .allow("")
    .default(""),
  BRAVE_SEARCH_KEY: optional,
  TAVILY_API_KEY: optional,
  RESEARCH_DEPTH: integer(2, 10, 5),
  RESEARCH_TIMEOUT_MS: integer(1000, 180000, 45000),
  TOOL_TIMEOUT_MS: integer(500, 60000, 9000),
  TOOL_CALL_LIMIT: integer(2, 40, 14),
  VERIFY_RETRIES: integer(0, 3, 1),
  SOURCE_CONCURRENCY: integer(1, 4, 2),
  SEARCH_CACHE_SECONDS: integer(0, 1800, 120),
  PLANNER_TIMEOUT_MS: integer(1000, 120000, 25000),
})
  .unknown()
  .validate(process.env);
if (error) throw new Error("Invalid setting: " + error.details[0].path[0]);

module.exports = {
  modelFile: value.SHUTTAPY_MODELFILE,
  providers: {
    searx: value.SEARXNG_URL,
    brave: value.BRAVE_SEARCH_KEY,
    tavily: value.TAVILY_API_KEY,
  },
  depth: value.RESEARCH_DEPTH,
  researchMs: value.RESEARCH_TIMEOUT_MS,
  toolMs: value.TOOL_TIMEOUT_MS,
  maxCalls: value.TOOL_CALL_LIMIT,
  retries: value.VERIFY_RETRIES,
  parallel: value.SOURCE_CONCURRENCY,
  cacheMs: value.SEARCH_CACHE_SECONDS * 1000,
  plannerMs: value.PLANNER_TIMEOUT_MS,
  maxPageBytes: 1024 * 1024,
  maxRedirects: 3,
  maxQuery: 240,
  maxFileBytes: 32000,
  localEndpoint: ["127.0.0.1", "localhost", "[::1]"].includes(
    new URL(config.OLLAMA_URL).hostname,
  ),
  modes: ["auto", "local", "web", "deep"],
};
