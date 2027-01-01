const mongoose = require("mongoose");
const logger = require("../utils/logger");
const config = require("./config");

const connectionOptions = {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 10000,
  socketTimeoutMS: 45000,
  family: 4,
};

// Mongoose owns reconnects. Keep process shutdown decisions in server.js.
mongoose.connection.on("error", (error) =>
  logger.error("MongoDB connection error: " + error.name),
);
mongoose.connection.on("disconnected", () =>
  logger.info("MongoDB disconnected"),
);
mongoose.connection.on("reconnected", () => logger.info("MongoDB reconnected"));

/** @returns {Promise<void>} Rejects if MongoDB cannot be reached at startup. */
async function connect() {
  await mongoose.connect(config.MONGO_URI, connectionOptions);
  logger.info("MongoDB connected");
}

module.exports = { connect, disconnect: () => mongoose.disconnect() };
