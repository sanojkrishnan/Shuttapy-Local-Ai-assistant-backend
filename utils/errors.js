/** Errors with messages that can safely be shown to a local client. */
class AppError extends Error {
  constructor(message, statusCode = 500, code = "REQUEST_FAILED") {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
  }
}

class ValidationError extends AppError {
  constructor(message) {
    super(message, 400, "VALIDATION_ERROR");
  }
}
module.exports = { AppError, ValidationError };
