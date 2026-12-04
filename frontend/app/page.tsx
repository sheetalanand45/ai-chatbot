
"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import {
  Bot,
  Plus,
  Send,
  MessageSquare,
  LogOut,
  Menu,
  X,
  Sparkles,
  User,
  Loader2,
  Trash2,
} from "lucide-react";

import api from "@/lib/api";
import { io, type Socket } from "socket.io-client";

type Message = {
  role: "user" | "assistant";
  content: string;
  isError?: boolean;
};

type Conversation = {
  _id: string;
  title: string;
  updatedAt: string;
};

// Clean common formatting mistakes in AI-generated Markdown
function formatAIContent(content: string) {
  let formatted = content.replace(/<br\s*\/?>/gi, "\n");

  const hasMarkdownTableSeparator =
    /^\s*\|?\s*:?-{3,}/m.test(formatted);

  const pipeCount = (formatted.match(/\|/g) || []).length;

  // Some AI responses use pipes as separators without a valid table.
  // Convert those sections into readable paragraphs.
  if (
    pipeCount >= 4 &&
    !hasMarkdownTableSeparator &&
    /\*\*[^*]+\*\*/.test(formatted)
  ) {
    formatted = formatted
      .split("|")
      .map((part) => part.trim())
      .filter(Boolean)
      .join("\n\n");
  }

  return formatted;
}

// Render formatted AI responses
function AIMessage({ content }: { content: string }) {
  const formattedContent = formatAIContent(content);

  return (
    <div className="ai-markdown min-w-0 text-sm leading-7 text-gray-200">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="mb-4 mt-5 text-2xl font-bold text-white">
              {children}
            </h1>
          ),

          h2: ({ children }) => (
            <h2 className="mb-3 mt-5 text-xl font-bold text-white">
              {children}
            </h2>
          ),

          h3: ({ children }) => (
            <h3 className="mb-2 mt-4 text-lg font-semibold text-white">
              {children}
            </h3>
          ),

          p: ({ children }) => (
            <p className="mb-3 last:mb-0">
              {children}
            </p>
          ),

          strong: ({ children }) => (
            <strong className="font-bold text-white">
              {children}
            </strong>
          ),

          ul: ({ children }) => (
            <ul className="mb-4 ml-5 list-disc space-y-2">
              {children}
            </ul>
          ),

          ol: ({ children }) => (
            <ol className="mb-4 ml-5 list-decimal space-y-2">
              {children}
            </ol>
          ),

          li: ({ children }) => (
            <li className="pl-1">
              {children}
            </li>
          ),

          blockquote: ({ children }) => (
            <blockquote className="my-4 border-l-4 border-violet-500 pl-4 text-gray-400">
              {children}
            </blockquote>
          ),

          hr: () => (
            <hr className="my-5 border-white/10" />
          ),

          table: ({ children }) => (
            <div className="my-4 w-full overflow-x-auto rounded-lg border border-white/10">
              <table className="w-full border-collapse text-left text-sm">
                {children}
              </table>
            </div>
          ),

          thead: ({ children }) => (
            <thead className="bg-violet-600/20 text-white">
              {children}
            </thead>
          ),

          th: ({ children }) => (
            <th className="border-b border-white/10 px-4 py-3 font-semibold">
              {children}
            </th>
          ),

          td: ({ children }) => (
            <td className="border-b border-white/10 px-4 py-3">
              {children}
            </td>
          ),

          pre: ({ children }) => (
            <pre className="my-4 overflow-x-auto rounded-xl border border-white/10 bg-[#09090f] p-4 text-sm leading-6">
              {children}
            </pre>
          ),

          code: ({ children, className, ...props }) => (
            <code
              className={`${
                className
                  ? "font-mono text-violet-300"
                  : "rounded bg-white/10 px-1.5 py-0.5 font-mono text-violet-300"
              }`}
              {...props}
            >
              {children}
            </code>
          ),

          a: ({ children, href }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-violet-400 underline underline-offset-4 hover:text-violet-300"
            >
              {children}
            </a>
          ),
        }}
      >
        {formattedContent}
      </ReactMarkdown>
    </div>
  );
}

export default function Home() {
  const router = useRouter();

  const [user, setUser] = useState<{ name: string } | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [pageLoading, setPageLoading] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const activeConversationRef = useRef<string | null>(null);
  const loadingRef = useRef(false);

  // Load all conversations
  async function loadConversations(): Promise<Conversation[]> {
    try {
      const response = await api.get("/chat/conversations");
      const chats = response.data.conversations || [];

      setConversations(chats);
      return chats;
    } catch (error) {
      console.error("Unable to load conversations:", error);
      return [];
    }
  }

  // Open an existing conversation
  async function openConversation(id: string) {
    if (loadingRef.current) return;

    try {
      const response = await api.get(`/chat/conversations/${id}`);
      const conversation = response.data.conversation;

      setConversationId(conversation._id);
      activeConversationRef.current = conversation._id;
      setMessages(conversation.messages || []);
      setSidebarOpen(false);
    } catch (error) {
      console.error("Unable to open conversation:", error);
    }
  }

  // Initialize chatbot
  useEffect(() => {
    async function initializeChat() {
      const token = localStorage.getItem("token");
      const savedUser = localStorage.getItem("user");

      if (!token) {
        router.replace("/login");
        return;
      }

      if (savedUser) {
        try {
          setUser(JSON.parse(savedUser));
        } catch {
          setUser({ name: "User" });
        }
      }

      try {
        const chats = await loadConversations();

        if (chats.length > 0) {
          const response = await api.get(
            `/chat/conversations/${chats[0]._id}`
          );

          const conversation = response.data.conversation;

          setConversationId(conversation._id);
          activeConversationRef.current = conversation._id;
          setMessages(conversation.messages || []);
        }
      } catch (error) {
        console.error("Unable to restore chat:", error);
      } finally {
        setPageLoading(false);
      }
    }

    initializeChat();
  }, [router]);

  // Socket.io connection and real-time synchronization
  useEffect(() => {
    const token = localStorage.getItem("token");

    if (!token) return;

    const socket = io(
    process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:5000",
    {
      auth: { token },
      transports: ["polling", "websocket"],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000,
    });

    socketRef.current = socket;

    socket.on("connect", () => {
      console.log("Socket.io connected:", socket.id);
    });

    socket.on("connect_error", (error) => {
      console.error("Socket.io connection error:", error.message);
    });

    socket.on("conversation:updated", async (data) => {
      if (data.senderSocketId === socket.id) return;

      console.log("Real-time conversation update:", data);

      await loadConversations();

      if (activeConversationRef.current === data.conversationId) {
        try {
          const response = await api.get(
            `/chat/conversations/${data.conversationId}`
          );

          setMessages(response.data.conversation.messages || []);

          console.log("Conversation refreshed in real time!");
        } catch (error) {
          console.error("Unable to refresh conversation:", error);
        }
      }
    });

    socket.on("disconnect", (reason) => {
      console.log("Socket.io disconnected:", reason);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  // Scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: "smooth",
    });
  }, [messages, loading]);

  // Start new chat
  const newChat = () => {
    if (loadingRef.current) return;

    setConversationId(null);
    activeConversationRef.current = null;
    setMessages([]);
    setInput("");
    setSidebarOpen(false);
  };

  // Send message
  const sendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();

    const message = input.trim();

    if (!message || loadingRef.current) return;

    const token = localStorage.getItem("token");

    if (!token) {
      router.replace("/login");
      return;
    }

    loadingRef.current = true;
    setLoading(true);
    setInput("");

    setMessages((previous) => [
      ...previous,
      { role: "user", content: message },
    ]);

    try {
      const response = await api.post("/chat/message", {
        message,
        conversationId,
        socketId: socketRef.current?.id || null,
      });

      console.log("Chat API response:", response.data);

      const reply = response.data?.reply;
      const newConversationId = response.data?.conversationId;

      if (!response.data?.success || typeof reply !== "string") {
        throw new Error("Invalid response received from the AI server.");
      }

      if (newConversationId) {
        setConversationId(newConversationId);
        activeConversationRef.current = newConversationId;
      }

      setMessages((previous) => [
        ...previous,
        { role: "assistant", content: reply },
      ]);

      await loadConversations();

    } catch (error: any) {
      console.error("Message error:", error);

      const errorMessage =
        error.response?.data?.message ||
        error.message ||
        "Unable to get a response. Please try again.";

      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: errorMessage,
          isError: true,
        },
      ]);

    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  // Delete conversation
  const deleteConversation = async (id: string) => {
    if (loadingRef.current) return;

    const confirmed = window.confirm(
      "Are you sure you want to delete this conversation? This action cannot be undone."
    );

    if (!confirmed) return;

    try {
      setDeletingId(id);

      await api.delete(`/chat/conversations/${id}`);

      setConversations((previous) =>
        previous.filter((chat) => chat._id !== id)
      );

      if (conversationId === id) {
        setConversationId(null);
        activeConversationRef.current = null;
        setMessages([]);
        setInput("");
      }

      console.log("Conversation deleted successfully!");

    } catch (error: any) {
      console.error("Delete conversation error:", error);

      alert(
        error.response?.data?.message ||
          "Unable to delete conversation. Please try again."
      );

    } finally {
      setDeletingId(null);
    }
  };

  // Logout
  const logout = () => {
    socketRef.current?.disconnect();
    socketRef.current = null;

    localStorage.removeItem("token");
    localStorage.removeItem("user");

    router.replace("/login");
  };

  // Initial loader
  if (pageLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#09090f] text-white">
        <Loader2 className="animate-spin text-violet-400" size={32} />
      </main>
    );
  }

  return (
    <main className="flex h-screen overflow-hidden bg-[#09090f] text-white">

      {/* Sidebar */}
      <aside
        className={`${
          sidebarOpen ? "flex" : "hidden"
        } absolute inset-y-0 left-0 z-30 w-72 flex-col border-r border-white/10 bg-[#11111a] md:relative md:flex`}
      >
        <div className="flex h-20 items-center justify-between border-b border-white/10 px-5">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-violet-600 p-2">
              <Bot size={23} />
            </div>

            <span className="text-xl font-bold">AI Assistant</span>
          </div>

          <button
            onClick={() => setSidebarOpen(false)}
            className="text-gray-400 hover:text-white md:hidden"
            aria-label="Close sidebar"
          >
            <X size={22} />
          </button>
        </div>

        {/* New Chat */}
        <div className="p-4">
          <button
            onClick={newChat}
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 font-semibold transition hover:bg-violet-700 disabled:opacity-50"
          >
            <Plus size={19} />
            New Chat
          </button>
        </div>

        {/* Conversation History */}
        <div className="flex-1 overflow-y-auto px-3">
          <p className="mb-3 px-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
            Recent Conversations
          </p>

          {conversations.length === 0 ? (
            <p className="px-3 py-4 text-sm text-gray-500">
              No conversations yet.
            </p>
          ) : (
            conversations.map((chat) => (
              <div
                key={chat._id}
                className={`mb-1 flex items-center rounded-lg transition hover:bg-white/5 ${
                  conversationId === chat._id ? "bg-white/10" : ""
                }`}
              >
                <button
                  onClick={() => openConversation(chat._id)}
                  disabled={loading}
                  className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-left text-sm disabled:opacity-50"
                >
                  <MessageSquare
                    size={17}
                    className="shrink-0 text-violet-400"
                  />

                  <span className="truncate">{chat.title}</span>
                </button>

                <button
                  onClick={() => deleteConversation(chat._id)}
                  disabled={deletingId === chat._id || loading}
                  title="Delete conversation"
                  aria-label={`Delete conversation: ${chat.title}`}
                  className="mr-2 rounded-lg p-2 text-gray-500 transition hover:bg-red-500/10 hover:text-red-400 disabled:opacity-40"
                >
                  {deletingId === chat._id ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Trash2 size={16} />
                  )}
                </button>
              </div>
            ))
          )}
        </div>

        {/* User Profile */}
        <div className="border-t border-white/10 p-4">
          <div className="mb-4 flex items-center gap-3">
            <div className="rounded-full bg-violet-600/20 p-2 text-violet-400">
              <User size={20} />
            </div>

            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {user?.name || "User"}
              </p>

              <p className="text-xs text-gray-500">
                Personal Account
              </p>
            </div>
          </div>

          <button
            onClick={logout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-gray-400 transition hover:bg-red-500/10 hover:text-red-400"
          >
            <LogOut size={18} />
            Logout
          </button>
        </div>
      </aside>

      {/* Main Chat Area */}
      <section className="flex min-w-0 flex-1 flex-col">

        {/* Header */}
        <header className="flex h-20 shrink-0 items-center justify-between border-b border-white/10 px-5 md:px-8">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="text-gray-400 hover:text-white"
              aria-label="Toggle sidebar"
            >
              <Menu size={23} />
            </button>

            <div>
              <h1 className="font-semibold">AI Chatbot</h1>

              <p className="text-xs text-gray-500">
                Your intelligent AI companion
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-full border border-green-500/20 bg-green-500/10 px-3 py-1.5">
            <span className="h-2 w-2 rounded-full bg-green-400" />
            <span className="text-xs text-green-400">AI Ready</span>
          </div>
        </header>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-8 md:px-10">

          {messages.length === 0 ? (
            <div className="flex min-h-full flex-col items-center justify-center text-center">
              <div className="mb-6 rounded-2xl border border-violet-500/20 bg-violet-500/10 p-5">
                <Sparkles size={42} className="text-violet-400" />
              </div>

              <h2 className="text-3xl font-bold">
                Hello, {user?.name?.split(" ")[0] || "there"}!
              </h2>

              <p className="mt-3 max-w-md text-sm leading-6 text-gray-400">
                I'm your AI assistant. Ask me anything, explore ideas,
                learn something new, or get help with your work.
              </p>

              <div className="mt-8 grid w-full max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  "Explain artificial intelligence",
                  "Help me learn JavaScript",
                  "Give me project ideas",
                  "Write a professional email",
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    onClick={() => setInput(suggestion)}
                    className="rounded-xl border border-white/10 bg-[#13131d] p-4 text-left text-sm text-gray-300 transition hover:border-violet-500/50 hover:bg-violet-500/5"
                  >
                    <Sparkles
                      size={16}
                      className="mb-2 text-violet-400"
                    />

                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-7">
              {messages.map((message, index) => (
                <div
                  key={index}
                  className={`flex gap-3 ${
                    message.role === "user"
                      ? "justify-end"
                      : "justify-start"
                  }`}
                >
                  {message.role === "assistant" && (
                    <div className="h-9 w-9 shrink-0 rounded-xl bg-violet-600 p-2">
                      <Bot size={20} />
                    </div>
                  )}

                  <div
                    className={`min-w-0 max-w-[90%] overflow-hidden rounded-2xl px-4 py-3 ${
                      message.role === "user"
                        ? "whitespace-pre-wrap bg-violet-600 text-sm leading-7 text-white"
                        : message.isError
                          ? "border border-red-500/30 bg-red-500/10 text-red-300"
                          : "border border-white/10 bg-[#171722]"
                    }`}
                  >
                    {message.role === "assistant" && !message.isError ? (
                      <AIMessage content={message.content} />
                    ) : (
                      <p className="whitespace-pre-wrap text-sm leading-7">
                        {message.content}
                      </p>
                    )}
                  </div>

                  {message.role === "user" && (
                    <div className="h-9 w-9 shrink-0 rounded-xl bg-gray-700 p-2">
                      <User size={20} />
                    </div>
                  )}
                </div>
              ))}

              {/* Typing Indicator */}
              {loading && (
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-violet-600 p-2">
                    <Bot size={20} />
                  </div>

                  <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#171722] px-4 py-3">
                    <span className="text-sm text-gray-400">
                      AI is thinking
                    </span>

                    <span className="flex gap-1">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet-400" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet-400 [animation-delay:150ms]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet-400 [animation-delay:300ms]" />
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Message Input */}
        <div className="shrink-0 border-t border-white/10 bg-[#09090f] px-4 py-5 md:px-10">
          <form
            onSubmit={sendMessage}
            className="mx-auto flex max-w-3xl items-end gap-3 rounded-2xl border border-white/10 bg-[#171722] p-3 focus-within:border-violet-500/50"
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder="Message your AI assistant..."
              rows={1}
              className="max-h-32 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-white outline-none placeholder:text-gray-500"
            />

            <button
              type="submit"
              disabled={!input.trim() || loading}
              aria-label="Send message"
              className="rounded-xl bg-violet-600 p-3 text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? (
                <Loader2 size={19} className="animate-spin" />
              ) : (
                <Send size={19} />
              )}
            </button>
          </form>

          <p className="mt-3 text-center text-xs text-gray-600">
            AI can make mistakes. Verify important information.
          </p>
        </div>
      </section>
    </main>
  );
}
