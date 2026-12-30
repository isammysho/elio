"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp, Bot, ChevronRight, Clock3,
  MessageCircle, Plus, Sparkles, User, Wifi, X
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_ELIO_API_URL;

type Conversation = {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
};

type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};

const suggestions = [
  {
    title: "Investigate an outage",
    prompt: "Why did my API go down? Analyse the latest monitoring evidence and explain the most likely cause."
  },
  {
    title: "Check API performance",
    prompt: "Which of my APIs are performing poorly? Compare their recent response times and identify concerning patterns."
  },
  {
    title: "Review recent incidents",
    prompt: "Summarise my recent API incidents, their current status, and what I should investigate first."
  },
  {
    title: "Inspect schema changes",
    prompt: "Have any of my monitored API endpoints experienced schema changes? Explain their significance."
  }
];

export default function ChatPanel() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const temporaryIdRef = useRef(-1);

  const token = () =>
    typeof window !== "undefined"
      ? localStorage.getItem("elio_session")
      : null;

  const request = useCallback(async (path: string, options: RequestInit = {}) => {
    const session = token();
    if (!session) throw new Error("Your session has expired. Sign in again.");

    if (!API) throw new Error("ELIO API URL is not configured.");

    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
        "X-ELIO-Session": session,
      },
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));

    if (response.status === 401) {
      throw new Error("Your session has expired. Please sign in again.");
    }

    if (!response.ok) {
      throw new Error(data.detail || `ELIO returned HTTP ${response.status}.`);
    }

    return data;
  }, []);

  const loadConversations = useCallback(async () => {
    const data = await request("/chat/conversations");
    setConversations(Array.isArray(data) ? data : []);
    return Array.isArray(data) ? data as Conversation[] : [];
  }, [request]);

  const loadMessages = useCallback(async (id: number) => {
    const data = await request(`/chat/conversations/${id}/messages`);
    setMessages(Array.isArray(data) ? data : []);
  }, [request]);

  useEffect(() => {
    let cancelled = false;

    async function initialise() {
      try {
        const data = await loadConversations();
        if (cancelled) return;

        if (data.length > 0) {
          setActiveId(data[0].id);
          await loadMessages(data[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load conversations.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    initialise();
    return () => { cancelled = true; };
  }, [loadConversations, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  async function createConversation() {
    setError("");

    try {
      const data = await request("/chat/conversations", {
        method: "POST",
        body: JSON.stringify({ title: "New conversation" }),
      });

      setActiveId(data.id);
      setMessages([]);
      setSidebarOpen(false);
      await loadConversations();
      inputRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create conversation.");
    }
  }

  async function selectConversation(id: number) {
    setActiveId(id);
    setSidebarOpen(false);
    setError("");

    try {
      await loadMessages(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load messages.");
    }
  }

  async function sendMessage(text = input) {
    const message = text.trim();
    if (!message || sending) return;

    setError("");
    setInput("");
    setSending(true);

    try {
      let conversationId = activeId;

      if (!conversationId) {
        const created = await request("/chat/conversations", {
          method: "POST",
          body: JSON.stringify({ title: message.slice(0, 70) }),
        });
        conversationId = created.id;
        setActiveId(conversationId);
      }

      const temporaryId = temporaryIdRef.current--;

      setMessages(previous => [
        ...previous,
        {
          id: temporaryId,
          role: "user",
          content: message,
          created_at: new Date().toISOString(),
        },
      ]);

      const answer = await request(
        `/chat/conversations/${conversationId}/messages`,
        {
          method: "POST",
          body: JSON.stringify({ message }),
        }
      );

      setMessages(previous => [
        ...previous.filter(item => item.id !== temporaryId),
        {
          id: temporaryId,
          role: "user",
          content: message,
          created_at: new Date().toISOString(),
        },
        answer,
      ]);

      await loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Message could not be sent.");
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  }

  return (
    <div className="relative flex min-h-[calc(100vh-150px)] overflow-hidden rounded-3xl border border-[#ebe8f1] bg-white shadow-sm">

      {sidebarOpen && (
        <button
          aria-label="Close conversation list"
          onClick={() => setSidebarOpen(false)}
          className="absolute inset-0 z-20 bg-[#211b35]/30 lg:hidden"
        />
      )}

      <aside className={`absolute inset-y-0 left-0 z-30 flex w-[270px] flex-col border-r border-[#eeeaf4] bg-[#fcfbfe] transition-transform lg:relative lg:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex items-center justify-between border-b border-[#eeeaf4] px-5 py-5">
          <div>
            <p className="text-xs font-bold tracking-[0.14em] text-[#a09aaa]">YOUR SPACE</p>
            <p className="mt-1 font-bold">Conversations</p>
          </div>
          <button onClick={() => setSidebarOpen(false)} className="rounded-lg p-2 text-[#9992a5] hover:bg-[#f2eff7] lg:hidden">
            <X size={18} />
          </button>
        </div>

        <div className="p-4">
          <button
            onClick={createConversation}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#7256ed] px-4 py-3 text-sm font-semibold text-white shadow-md shadow-[#7256ed]/15 transition hover:bg-[#6144d9]"
          >
            <Plus size={17} /> New conversation
          </button>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          {loading ? (
            <p className="px-3 py-5 text-xs text-[#a09aaa]">Loading conversations...</p>
          ) : conversations.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <MessageCircle className="mx-auto text-[#c3b9e9]" size={24} />
              <p className="mt-3 text-xs leading-5 text-[#9992a5]">Your conversations will appear here.</p>
            </div>
          ) : conversations.map(conversation => (
            <button
              key={conversation.id}
              onClick={() => selectConversation(conversation.id)}
              className={`flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left transition ${activeId === conversation.id ? "bg-[#f0ebff] text-[#654bd0]" : "text-[#817b90] hover:bg-[#f5f3f8]"}`}
            >
              <MessageCircle size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold">{conversation.title}</span>
                <span className="mt-1 block text-[10px] opacity-65">{conversation.message_count} messages</span>
              </span>
            </button>
          ))}
        </div>

        <div className="border-t border-[#eeeaf4] p-4">
          <div className="flex items-center gap-2 rounded-xl bg-[#f1effa] p-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-[#7256ed]">
              <Sparkles size={16} />
            </div>
            <div>
              <p className="text-xs font-bold text-[#55448d]">ELIO Intelligence</p>
              <p className="mt-0.5 text-[10px] text-[#9992a5]">Workspace-aware assistance</p>
            </div>
          </div>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col bg-white">
        <div className="flex items-center justify-between border-b border-[#eeeaf4] px-4 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setSidebarOpen(true)} className="rounded-lg p-2 text-[#817b90] hover:bg-[#f5f3f8] lg:hidden">
              <ChevronRight size={19} />
            </button>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#f0ebff] text-[#7256ed]">
              <Sparkles size={19} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-bold">Talk to ELIO</h2>
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#9992a5]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#45b77d]" />
                Your personal API reliability agent
              </p>
            </div>
          </div>
          <div className="hidden items-center gap-2 rounded-full bg-[#effaf3] px-3 py-2 text-[11px] font-semibold text-[#39966a] sm:flex">
            <Wifi size={13} /> Workspace connected
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-7 sm:px-8">
          {loading ? (
            <div className="flex h-full min-h-[300px] items-center justify-center text-sm text-[#9992a5]">
              <Sparkles className="mr-2 animate-pulse text-[#8065ed]" size={18} />
              Preparing your workspace...
            </div>
          ) : messages.length === 0 ? (
            <div className="mx-auto flex min-h-[440px] max-w-2xl flex-col justify-center">
              <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f0ebff] text-[#7256ed]">
                <Bot size={27} />
              </div>
              <p className="text-sm font-semibold text-[#8d7bd1]">YOUR RELIABILITY PARTNER</p>
              <h1 className="mt-3 text-3xl font-bold tracking-tight text-[#29233b] sm:text-4xl">
                Your APIs have a new best friend.
              </h1>
              <p className="mt-4 max-w-lg text-sm leading-7 text-[#8d8799]">
                Ask ELIO about API health, incidents, performance and schema changes. It uses your workspace monitoring evidence to help you understand what is happening and what to do next.
              </p>

              <div className="mt-9 grid gap-3 sm:grid-cols-2">
                {suggestions.map(item => (
                  <button
                    key={item.title}
                    onClick={() => sendMessage(item.prompt)}
                    disabled={sending}
                    className="group rounded-2xl border border-[#ebe8f1] bg-[#fdfcff] p-4 text-left transition hover:border-[#cfc4fa] hover:bg-[#f8f5ff] disabled:opacity-50"
                  >
                    <span className="flex items-center justify-between text-sm font-semibold text-[#39324c]">
                      {item.title}
                      <ChevronRight size={16} className="text-[#a99be2] transition group-hover:translate-x-1" />
                    </span>
                    <span className="mt-2 block text-xs leading-5 text-[#9992a5]">{item.prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-7">
              {messages.map(message => (
                <div key={message.id} className={`flex gap-3 ${message.role === "user" ? "flex-row-reverse" : ""}`}>
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${message.role === "assistant" ? "bg-[#f0ebff] text-[#7256ed]" : "bg-[#eaf5ff] text-[#438dc8]"}`}>
                    {message.role === "assistant" ? <Sparkles size={17} /> : <User size={17} />}
                  </div>
                  <div className={`min-w-0 max-w-[85%] rounded-2xl px-4 py-3.5 ${message.role === "assistant" ? "bg-[#f8f7fb] text-[#39334a]" : "bg-[#7256ed] text-white"}`}>
                    <p className="mb-2 text-[10px] font-bold uppercase tracking-wider opacity-60">
                      {message.role === "assistant" ? "ELIO" : "You"}
                    </p>
                    <div className="whitespace-pre-wrap break-words text-sm leading-7">{message.content}</div>
                  </div>
                </div>
              ))}

              {sending && (
                <div className="flex gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#f0ebff] text-[#7256ed]">
                    <Sparkles size={17} />
                  </div>
                  <div className="rounded-2xl bg-[#f8f7fb] px-4 py-4">
                    <div className="flex items-center gap-2 text-xs text-[#8d8799]">
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#a38eec]" />
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#a38eec] [animation-delay:150ms]" />
                      <span className="h-2 w-2 animate-bounce rounded-full bg-[#a38eec] [animation-delay:300ms]" />
                      ELIO is analysing your monitoring data...
                    </div>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {error && (
          <div className="mx-4 mb-3 flex items-start gap-2 rounded-xl border border-[#f2d5da] bg-[#fff6f7] px-4 py-3 text-xs text-[#b34e61] sm:mx-8">
            <span className="flex-1">{error}</span>
            <button onClick={() => setError("")}><X size={15} /></button>
          </div>
        )}

        <div className="border-t border-[#eeeaf4] bg-white p-4 sm:px-8 sm:py-5">
          <div className="mx-auto max-w-3xl">
            <div className="flex items-end gap-3 rounded-2xl border border-[#e8e3f0] bg-[#fdfcff] p-2.5 shadow-sm transition focus-within:border-[#b8a8f2] focus-within:ring-4 focus-within:ring-[#7256ed]/5">
              <textarea
                ref={inputRef}
                value={input}
                onChange={event => setInput(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask ELIO about your APIs..."
                rows={1}
                maxLength={5000}
                disabled={sending || loading}
                className="max-h-36 min-h-[42px] flex-1 resize-y bg-transparent px-3 py-2 text-sm text-[#39334a] outline-none placeholder:text-[#aaa4b5] disabled:opacity-50"
              />
              <button
                onClick={() => sendMessage()}
                disabled={!input.trim() || sending || loading}
                aria-label="Send message"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#7256ed] text-white transition hover:bg-[#6144d9] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ArrowUp size={19} />
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between px-1 text-[10px] text-[#aaa4b5]">
              <span>ELIO uses your workspace monitoring evidence.</span>
              <span className="hidden items-center gap-1 sm:flex"><Clock3 size={11} /> Enter to send · Shift + Enter for a new line</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
