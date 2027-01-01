const isTrustedClient = require("../config/local");
const { Server } = require("socket.io");
const logger = require("./logger");
const config = require("../config/config");
const {
  registerSystemSocketRoutes,
  registerShuttapySocketRoutes,
} = require("../routes/systemSocket");

const initializeSocket = (server) => {
  const io = new Server(server, {
    allowRequest: (req, done) => done(null, isTrustedClient(req)),
    cors: {
      origin: config.CORS.ORIGIN,
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  io.on("connection", (socket) => {
    logger.info(`Client connected: ${socket.id}`);
    registerSystemSocketRoutes(socket);
    registerShuttapySocketRoutes(socket);
    socket.on("disconnect", (reason) => {
      logger.info(`Client disconnected: ${socket.id} (${reason})`);
    });
  });

  logger.info("Socket.IO initialized successfully");
  return io;
};

module.exports = { initializeSocket };
