const { sendSuccess } = require("../utils/response");

const { ValidationError } = require("../utils/errors");
const logger = require("../utils/logger");

// A base class that all other controllers extend
// to share common functionality.
class BaseController {
  static asyncHandler(fn) {
    // Catches errors from synchronous code and async handlers.
    return (req, res, next) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };
  }

  // Validates request body against a Joi schema.
  static validateRequest(schema, data) {
    const { error, value } = schema.validate(data, {
      abortEarly: false,
    });

    if (error) {
      const messages = error.details.map((detail) => detail.message).join(", ");

      throw new ValidationError(messages);
    }

    return value;
  }

  static sendSuccess(res, message, data = null, statusCode = 200) {
    return sendSuccess(res, message, data, statusCode);
  }

  static startTextStream(res, statusCode = 200) {
    if (res.headersSent) {
      throw new Error("Response headers have already been sent.");
    }

    res.status(statusCode);

    res.setHeader("Content-Type", "text/plain; charset=utf-8");

    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");

    // Do not set Content-Length for a streamed response.
    return res;
  }

  // Writes a text chunk to the HTTP response.
  static sendStreamChunk(res, chunk) {
    if (res.destroyed || res.writableEnded) {
      return false;
    }

    return res.write(chunk);
  }

  // Ends the streamed response.
  static endStream(res) {
    if (!res.destroyed && !res.writableEnded) {
      res.end();
    }
  }

  static logAction(action, details) {
    logger.info(action, details);
  }
}
module.exports = BaseController;
