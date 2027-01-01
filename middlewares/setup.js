const isTrustedClient = require("../config/local");
const express = require("express");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const config = require("../config/config");
const { default: helmet } = require("helmet");
const requestLogger = require("./requestLogger");

const setupMiddleware = (app) => {
  app.use((req, res, next) =>
    isTrustedClient(req) ? next() : res.sendStatus(403),
  );
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );

  const limiter = (max, skip) =>
    rateLimit({
      windowMs: config.RATE_LIMIT.WINDOW_MS,
      max,
      message: {
        success: false,
        message: "Too many requests from this IP, please try again later.",
      },
      skip,
      standardHeaders: true,
      legacyHeaders: false,
    });
  app.use(limiter(config.RATE_LIMIT.READS, (req) => req.method !== "GET"));
  app.use(
    limiter(config.RATE_LIMIT.WRITES, (req) =>
      ["GET", "OPTIONS"].includes(req.method),
    ),
  );

  const corsOptions = {
    origin: config.CORS.ORIGIN,
    credentials: config.CORS.CREDENTIALS,
    exposedHeaders: ["X-Conversation-Id"],
    optionsSuccessStatus: 200,
    methods: config.CORS.METHODS,
    allowedHeaders: config.CORS.ALLOWED_HEADERS,
  };
  app.use(cors(corsOptions));

  app.use(requestLogger);
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true, limit: "10mb" }));

  app.get("/health", (req, res) => {
    res.status(200).json({
      success: true,
      message: "Server is running",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: config.NODE_ENV,
    });
  });
};

module.exports = { setupMiddleware };
