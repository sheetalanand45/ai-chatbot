
const express = require("express");
const router = express.Router();

const protect = require("../middleware/authMiddleware");

const {
  sendMessage,
  getConversations,
  getConversation,
  deleteConversation
} = require("../controllers/chatController");

// Send a message
router.post("/message", protect, sendMessage);

// Get all conversations
router.get("/conversations", protect, getConversations);

// Get a specific conversation
router.get("/conversations/:id", protect, getConversation);

// Delete a conversation
router.delete("/conversations/:id", protect, deleteConversation);

module.exports = router;
