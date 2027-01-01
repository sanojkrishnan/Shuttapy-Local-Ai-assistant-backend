const chatRoute = require("./chatRoute");
const systemRoute = require("./systemRoute.js");

exports.setupRoutes = (app) => {
  app.use("/api/chat", chatRoute);
  app.use("/api/system", systemRoute);
  app.use("/api", require("./library"));
};
