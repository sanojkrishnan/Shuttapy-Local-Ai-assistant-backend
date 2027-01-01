const Base = require("./BaseController");
const schemas = require("../validation/library");
const { AppError } = require("../utils/errors");
/** Validate route input and keep JSON envelopes out of the services.
 * @param {string|null} schema Key in validation/library, or null for ID-only routes.
 * @param {Function} action Receives validated data and optional resource ID.
 * @returns {Function} Express handler. Missing resources produce a 404.
 */
module.exports = function libraryHandler(schema, action) {
  return Base.asyncHandler(async (req, res) => {
    const { id } = req.params.id
      ? Base.validateRequest(schemas.params, req.params)
      : {};
    const data = schema
      ? Base.validateRequest(
          schemas[schema],
          (req.method === "GET" ? req.query : req.body) ?? {},
        )
      : {};
    const result = await action(data, id);
    if (!result) throw new AppError("Record not found", 404);
    Base.sendSuccess(res, "OK", result, req.method === "POST" ? 201 : 200);
  });
};
