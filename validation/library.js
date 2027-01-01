const policy = require("../config/chat");
const Joi = require("joi");
const config = require("../config/config");
const id = Joi.string().hex().lowercase().length(24);
const page = {
  page: Joi.number().integer().min(1).max(100000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(25),
};
const title = Joi.string().trim().min(1).max(policy.titleLimit);
const mode = Joi.string().valid(
  "chat",
  "files",
  "code",
  "browser",
  "voice",
  "images",
  "video",
  "knowledge",
  "agents",
);
const memory = {
  content: Joi.string().trim().min(1).max(policy.memoryLimit),
  category: Joi.string().valid(...policy.categories),
  enabled: Joi.boolean(),
};
exports.params = Joi.object({ id: id.required() });
exports.page = Joi.object(page);
exports.list = Joi.object({
  ...page,
  archived: Joi.boolean().default(false),
  q: Joi.string().trim().max(100).allow(""),
});
exports.create = Joi.object({
  title,
  mode,
  model: Joi.string().valid(config.OLLAMA_MODEL),
  creationKey: Joi.string().uuid(),
});
exports.patch = Joi.object({
  title,
  mode,
  pinned: Joi.boolean(),
  archived: Joi.boolean(),
}).min(1);
exports.memory = Joi.object(memory).fork(["category", "content"], (field) =>
  field.required(),
);
exports.change = Joi.object(memory).min(1);
exports.settings = Joi.object({ enabled: Joi.boolean().required() });
