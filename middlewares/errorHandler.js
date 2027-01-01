const logger = require("../utils/logger");
const { sendError } = require("../utils/response");
const { AppError } = require("../utils/errors");

/** Convert known failures to public messages without exposing request data or a stack trace. */
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  logger.error("Request " + res.locals.requestId + " failed: " + error.name);
  if (error instanceof AppError)
    return sendError(res, error.message, error.statusCode, error.code);
  if (error.code === 11000) {
    const message = error.keyPattern?.normalized
      ? "Memory already exists"
      : "Record already exists";
    return sendError(res, message, 400, "DUPLICATE_RECORD");
  }
  if (error.name === "CastError")
    return sendError(res, "Resource not found", 404);
  if (error.name === "ValidationError")
    return sendError(res, "Record validation failed", 400);
  if (error.type === "entity.parse.failed")
    return sendError(res, "Malformed JSON", 400);
  if (error.type === "entity.too.large")
    return sendError(res, "Request body too large", 413);
  return sendError(res, "Request failed", error.statusCode || 500);
}
function notFound(req, res) {
  return sendError(res, "Route not found", 404, "NOT_FOUND");
}
module.exports = { errorHandler, notFound };
