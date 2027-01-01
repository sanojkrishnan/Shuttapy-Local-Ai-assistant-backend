const settings = require("../config/agent");
const { messageLimit } = require("../config/chat");
const Joi = require("joi");
exports.chatSchema = Joi.object({
  model:Joi.string().max(160).pattern(/^[a-z0-9_.:/-]+$/i),researchMode: Joi.string()
    .valid(...settings.modes)
    .default("auto"),
  attachment: Joi.object({
    name: Joi.string().max(255).required(),
    content: Joi.string().max(settings.maxFileBytes).required(),
  }),
  message: Joi.string().trim().min(1).max(messageLimit).required(),
  conversationId: Joi.string().hex().lowercase().length(24),
  requestId: Joi.string().uuid(),
  regenerate: Joi.boolean().default(false),
}).when(Joi.object({ regenerate: Joi.valid(true).required() }).unknown(), {
  then: Joi.object({
    conversationId: Joi.required(),
    requestId: Joi.required(),
  }),
});
