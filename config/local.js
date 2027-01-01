const config = require("./config");
// The listener binds to loopback. Reject untrusted Host headers and browser origins too.
module.exports = function isTrustedClient(req) {
  const { origin, host } = req.headers;
  return (
    /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host || "") &&
    (!origin || origin === config.CORS.ORIGIN)
  );
};
