const express = require("express");
const router = express.Router();
const ChatController = require("../controller/chatController");

router.post("/fetch", ChatController.makeChat);

module.exports = router;
