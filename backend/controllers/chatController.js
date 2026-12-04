
const { GoogleGenAI } = require("@google/genai");
const Groq = require("groq-sdk");
const mongoose = require("mongoose");
const { performance } = require("perf_hooks");

const Conversation = require("../models/Conversation");

const gemini = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY
});

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY
});

// Maximum waiting times
const GEMINI_TIMEOUT = 8000;
const GROQ_TIMEOUT = 15000;

// Prevent one slow provider from blocking the fallback
function withTimeout(promise, milliseconds, provider) {
  let timeoutId;

  const timeoutPromise = new Promise((resolve, reject) => {
    timeoutId = setTimeout(() => {
      reject(
        new Error(`${provider} timed out after ${milliseconds / 1000} seconds`)
      );
    }, milliseconds);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutId);
  });
}

// Generate AI response using Gemini first and Groq as fallback

// Generate AI response using Groq first and Gemini as fallback
async function generateAIResponse(message, history) {

  // Try Groq first
  try {
    console.log("\nTrying Groq...");

    const startTime = performance.now();

    const groqMessages = [
      ...history.map(item => ({
        role: item.role === "model" ? "assistant" : "user",
        content: item.parts.map(part => part.text).join("\n")
      })),
      {
        role: "user",
        content: message
      }
    ];

    const completion = await withTimeout(
      groq.chat.completions.create({
        model: "openai/gpt-oss-120b",
        messages: groqMessages,
        temperature: 0.7,
        max_tokens: 1024
      }),
      GROQ_TIMEOUT,
      "Groq"
    );

    console.log(
      `Groq response time: ${Math.round(performance.now() - startTime)} ms`
    );

    const reply = completion.choices[0]?.message?.content;

    if (!reply) {
      throw new Error("Groq returned an empty response");
    }

    console.log("Groq response successful!");

    return reply;

  } catch (error) {
    console.error("Groq failed:", error.message);
    console.log("Switching to Gemini...");
  }

  // Gemini fallback
  try {
    const startTime = performance.now();

    const chat = gemini.chats.create({
      model: "gemini-3.8-flash",
      history
    });

    const response = await withTimeout(
      chat.sendMessage({ message }),
      GEMINI_TIMEOUT,
      "Gemini"
    );

    console.log(
      `Gemini response time: ${Math.round(performance.now() - startTime)} ms`
    );

    if (!response.text) {
      throw new Error("Gemini returned an empty response");
    }

    console.log("Gemini response successful!");

    return response.text;

  } catch (error) {
    console.error("Gemini failed:", error.message);

    throw new Error(
      "Both AI providers are currently unavailable. Please try again."
    );
  }
}


// Send a message
exports.sendMessage = async (req, res) => {
  try {
    const { message, conversationId, socketId } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({
        success: false,
        message: "Message is required"
      });
    }

    let conversation;

    // Find existing conversation
    if (conversationId) {
      if (!mongoose.isValidObjectId(conversationId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid conversation ID"
        });
      }

      conversation = await Conversation.findOne({
        _id: conversationId,
        user: req.userId
      });

      if (!conversation) {
        return res.status(404).json({
          success: false,
          message: "Conversation not found"
        });
      }

    } else {
      // Create new conversation
      conversation = await Conversation.create({
        user: req.userId,
        title: message.trim().slice(0, 40),
        messages: []
      });
    }

    // Use only the latest 8 previous messages
    const history = conversation.messages.slice(-8).map(item => ({
      role: item.role === "assistant" ? "model" : "user",
      parts: [{ text: item.content }]
    }));

    // Generate AI response
    const aiReply = await generateAIResponse(
      message.trim(),
      history
    );

    // Save user message and AI response
    conversation.messages.push(
      {
        role: "user",
        content: message.trim()
      },
      {
        role: "assistant",
        content: aiReply
      }
    );

    await conversation.save();

    // Notify other connected sessions
    const io = req.app.get("io");

    if (io) {
      io.to(`user:${req.userId}`).emit("conversation:updated", {
        conversationId: conversation._id.toString(),
        senderSocketId:
          typeof socketId === "string" ? socketId : null
      });
    }

    return res.status(200).json({
      success: true,
      conversationId: conversation._id,
      reply: aiReply
    });

  } catch (error) {
    console.error("Chat error:", error.message);

    return res.status(500).json({
      success: false,
      message: error.message || "Unable to generate AI response"
    });
  }
};

// Get all conversations
exports.getConversations = async (req, res) => {
  try {
    const conversations = await Conversation.find({
      user: req.userId
    })
      .select("title createdAt updatedAt")
      .sort({ updatedAt: -1 });

    return res.json({
      success: true,
      conversations
    });

  } catch (error) {
    console.error("Fetch conversations error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch conversations"
    });
  }
};

// Get a specific conversation
exports.getConversation = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid conversation ID"
      });
    }

    const conversation = await Conversation.findOne({
      _id: req.params.id,
      user: req.userId
    });

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: "Conversation not found"
      });
    }

    return res.json({
      success: true,
      conversation
    });

  } catch (error) {
    console.error("Get conversation error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch conversation"
    });
  }
};

// Delete a specific conversation
exports.deleteConversation = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid conversation ID"
      });
    }

    const conversation = await Conversation.findOneAndDelete({
      _id: id,
      user: req.userId
    });

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: "Conversation not found"
      });
    }

    return res.status(200).json({
      success: true,
      message: "Conversation deleted successfully",
      conversationId: id
    });

  } catch (error) {
    console.error("Delete conversation error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to delete conversation"
    });
  }
};
