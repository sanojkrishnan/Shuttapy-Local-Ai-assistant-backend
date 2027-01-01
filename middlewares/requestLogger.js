const { randomUUID } = require("node:crypto");
const logger = require("../utils/logger");

/** Log route templates only. Query strings and path parameters may contain user data. */
module.exports = function requestLogger(req, res, next) {
  res.locals.requestId = randomUUID();
  const started = Date.now();
  res.once("close", () => {
    const route = req.route?.path || "unmatched";
    const status = res.writableFinished ? res.statusCode : "interrupted";
    logger.info(
      [
        res.locals.requestId,
        req.method,
        route,
        status,
        Date.now() - started + "ms",
      ].join(" "),
    );
  });
  next();
};
