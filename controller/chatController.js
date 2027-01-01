const { AppError } = require("../utils/errors");
const logger = require("../utils/logger");
const Base = require("./BaseController");
const Chat = require("../services/ChatService");
const { chatSchema } = require("../validation/chatValidation");

/** Opt-in NDJSON carries only public stage names and visible output.
 * Legacy callers retain the original text stream and pre-stream JSON errors. */
exports.makeChat = Base.asyncHandler(async (req, res) => {
  const input = Base.validateRequest(chatSchema, req.body || {});
  const events = req.get("Accept") === "application/x-ndjson";
  const controller = new AbortController();
  function disconnect() {
    if (!res.writableEnded) controller.abort();
  }
  function event(type, data) {
    if (!events || res.destroyed) return;
    if (!res.headersSent) {
      Base.startTextStream(res);
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    }
    Base.sendStreamChunk(res, JSON.stringify({ type, ...data }) + "\n");
  }
  res.once("close", disconnect);
  try {
    const result = await Chat.makeChat({
      ...input,
      signal: controller.signal,
      activity: (label) => event("activity", { label }),
      onChunk: (chunk, id) => {
        if (events) return event("text", { chunk, conversationId: id });
        if (!res.headersSent) {
          res.setHeader("X-Conversation-Id", id);
          Base.startTextStream(res);
        }
        Base.sendStreamChunk(res, chunk);
      },
    });
    event("done", { sources: result?.sources || [] });
    Base.endStream(res);
  } catch (error) {
    if (res.destroyed) return;
    if (!res.headersSent) throw error;
    logger.error("Chat stream interrupted: " + error.name);
    if (!events) return res.destroy();
    event("error", {
      message:
        error instanceof AppError
          ? error.message
          : "I couldn't complete that request.",
    });
    Base.endStream(res);
  } finally {
    res.off("close", disconnect);
  }
});
