const http = require("node:http");
const express = require("express");
const config = require("./config/config");
const database = require("./config/database");
const { setupMiddleware } = require("./middlewares/setup");
const { errorHandler, notFound } = require("./middlewares/errorHandler");
const { setupRoutes } = require("./routes");
const chatService = require("./services/ChatService");
const logger = require("./utils/logger");
const { initializeSocket } = require("./utils/socket");

const app = express();
const server = http.createServer(app);
const shutdownTimeoutMs = 5000;

function failStartup(error) {
  // MongoDB and HTTP error messages can include credentials or request data.
  logger.error(
    "Server startup failed: " +
      error.name +
      " (" +
      (error.code || "check configuration and MongoDB") +
      ")",
  );
  process.exit(1);
}

/** Close clients first so their cancellation handlers can save partial replies. */
function registerShutdown(socketServer) {
  let stopping = false;
  async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    logger.info("Closing server after " + signal);
    setTimeout(() => {
      logger.error("Shutdown deadline exceeded");
      process.exit(1);
    }, shutdownTimeoutMs).unref();

    try {
      // Socket.IO closes its underlying HTTP server too.
      const closed = new Promise((resolve) => socketServer.close(resolve));
      server.closeAllConnections();
      await closed;
      await chatService.drain();
      await database.disconnect();
      process.exit(0);
    } catch (error) {
      logger.error("Shutdown failed: " + error.name);
      process.exit(1);
    }
  }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  if (config.NODE_ENV === "test" && process.send)
    process.once("disconnect", () => shutdown("test shutdown"));
}

/** Recover interrupted turns before exposing history to the first client. */
async function start() {
  await database.connect();
  await chatService.recover();
  setupMiddleware(app);
  setupRoutes(app);
  app.use(notFound);
  app.use(errorHandler);
  registerShutdown(initializeSocket(server));
  server.once("error", failStartup);
  server.listen(config.PORT, "127.0.0.1", () => {
    const { port } = server.address();
    if (config.NODE_ENV === "test") process.send?.(port);
    logger.info("Listening on loopback port " + port);
  });
}

start().catch(failStartup);
module.exports = app;
