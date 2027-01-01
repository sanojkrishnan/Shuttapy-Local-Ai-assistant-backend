function metadata(res) {
  return {
    timestamp: new Date().toISOString(),
    requestId: res.locals.requestId,
  };
}

function sendSuccess(res, message, data = null, statusCode = 200) {
  const response = { success: true, message, ...metadata(res) };
  if (data !== null) response.data = data;
  return res.status(statusCode).json(response);
}

/** Pass only messages suitable for the browser. Raw driver errors can include user data. */
function sendError(res, message, statusCode = 500, code = "REQUEST_FAILED") {
  return res.status(statusCode).json({
    success: false,
    error: { message, statusCode, code },
    ...metadata(res),
  });
}
module.exports = { sendSuccess, sendError };
