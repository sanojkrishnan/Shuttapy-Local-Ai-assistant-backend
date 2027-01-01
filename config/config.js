require("dotenv").config({ quiet: true });
const Joi = require("joi");
const { value: env, error } = Joi.object({
  PORT: Joi.number().port().default(3000),
  MONGO_URI: Joi.string()
    .pattern(/^mongodb(\+srv)?:\/\//)
    .default("mongodb://127.0.0.1:27017/shuttapy"),
  NODE_ENV: Joi.string()
    .valid("development", "test", "production")
    .default("development"),
  CORS_STR: Joi.string()
    .uri({ scheme: ["http", "https"] })
    .default("http://localhost:5173"),
  OLLAMA_URL: Joi.string()
    .uri({ scheme: ["http", "https"] })
    .default("http://127.0.0.1:11434"),
  OLLAMA_MODEL: Joi.string().trim().required(),
  SYSTEM_PROMPT: Joi.string().allow("").default(""),
  CONTEXT_WINDOW: Joi.number().integer().min(1024).max(1048576).default(4096),
  RESPONSE_TOKENS: Joi.number().integer().positive().default(768),
})
  .unknown()
  .validate(process.env);
if (error)
  throw new Error("Invalid environment variable: " + error.details[0].path[0]);
if (
  env.CONTEXT_WINDOW - env.RESPONSE_TOKENS <
  Buffer.byteLength(env.SYSTEM_PROMPT) + 512
)
  throw new Error("Insufficient context for system instructions");

module.exports = {
  PORT: env.PORT,
  SYSTEM_PROMPT: env.SYSTEM_PROMPT,
  CONTEXT_WINDOW: env.CONTEXT_WINDOW,
  RESPONSE_TOKENS: env.RESPONSE_TOKENS,

  MONGO_URI: env.MONGO_URI,

  CORS: {
    ORIGIN: env.CORS_STR,
    CREDENTIALS: true,
    METHODS: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    ALLOWED_HEADERS: ["Content-Type", "Authorization", "X-Requested-With"],
  },
  NODE_ENV: env.NODE_ENV,

  RATE_LIMIT: {
    WINDOW_MS: 15 * 60 * 1000,
    READS: 600,
    WRITES: 100,
  },

  OLLAMA_URL: env.OLLAMA_URL,

  OLLAMA_MODEL: env.OLLAMA_MODEL,
};
