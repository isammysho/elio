"use client";

import { useEffect, useState } from "react";
import {
  Bell, CheckCircle2, ExternalLink, MessageCircle,
  RefreshCw, Send, ShieldCheck, Unplug, AlertCircle
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_ELIO_API_URL;

type Preferences = {
  downtime: boolean;
  recovery: boolean;
  latency: boolean;
  schema_changes: boolean;
  incident_reports: boolean;
};

const defaults: Preferences = {
  downtime: true,
  recovery: true,
  latency: true,
  schema_changes: true,
  incident_reports: true,
};

export default function NotificationsPanel() {
  const [connected, setConnected] = useState(false);
  const [connectedAt, setConnectedAt] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<Preferences>(defaults);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [deepLink, setDeepLink] = useState("");

  function token() {
    return localStorage.getItem("elio_session");
  }

  async function request(path: string, options: RequestInit = {}) {
    const session = token();
    if (!session) throw new Error("Your session has expired. Sign in again.");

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

    if (!response.ok) {
      throw new Error(data.detail || "ELIO could not complete the request.");
    }

    return data;
  }

  async function loadStatus() {
    setLoading(true);
    setError("");

    try {
      const data = await request("/telegram/status");
      setConnected(data.connected);
      setConnectedAt(data.connected_at);
      setPreferences({ ...defaults, ...data.preferences });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Telegram settings.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connectTelegram() {
    setLinking(true);
    setError("");
    setSuccess("");

    try {
      const data = await request("/telegram/link", { method: "POST" });
      setDeepLink(data.deep_link);
      window.open(data.deep_link, "_blank", "noopener,noreferrer");
      setSuccess("Telegram opened. Press Start in the bot, then refresh the connection status.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create Telegram connection.");
    } finally {
      setLinking(false);
    }
  }

  async function savePreferences(next: Preferences) {
    setPreferences(next);
    setSaving(true);
    setError("");
    setSuccess("");

    try {
      await request("/telegram/preferences", {
        method: "POST",
        body: JSON.stringify(next),
      });
      setSuccess("Notification preferences saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save preferences.");
      await loadStatus();
    } finally {
      setSaving(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    setError("");
    setSuccess("");

    try {
      await request("/telegram/test", { method: "POST" });
      setSuccess("Test notification sent. Check your Telegram chat.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test notification failed.");
    } finally {
      setTesting(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect Telegram from this ELIO workspace?")) return;

    setError("");
    setSuccess("");

    try {
      await request("/telegram/disconnect", { method: "POST" });
      setConnected(false);
      setConnectedAt(null);
      setDeepLink("");
      setSuccess("Telegram has been disconnected.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect Telegram.");
    }
  }

  const options: { key: keyof Preferences; title: string; description: string }[] = [
    { key: "downtime", title: "API downtime", description: "When an API becomes unavailable or an incident is opened." },
    { key: "recovery", title: "API recovery", description: "When an API returns to a healthy state." },
    { key: "latency", title: "Latency alerts", description: "When ELIO detects abnormal response times." },
    { key: "schema_changes", title: "Schema changes", description: "When an API response structure changes." },
    { key: "incident_reports", title: "Incident reports", description: "Updates and investigation reports about API incidents." },
  ];

  return (
    <div className="max-w-4xl">
      <div>
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f0ebff] text-[#7256ed]">
            <Bell size={23} />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Notifications</h1>
            <p className="mt-1 text-sm text-[#8d8799]">
              Keep up with your APIs wherever you are.
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div className="mt-6 flex items-start gap-3 rounded-xl border border-[#f2d5da] bg-[#fff6f7] p-4 text-sm text-[#b34e61]">
          <AlertCircle size={18} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="mt-6 flex items-start gap-3 rounded-xl border border-[#d5eee0] bg-[#f1fbf5] p-4 text-sm text-[#32845c]">
          <CheckCircle2 size={18} className="shrink-0" />
          <span>{success}</span>
        </div>
      )}

      <section className="mt-8 rounded-2xl border border-[#ebe8f1] bg-white p-6">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eaf5ff] text-[#3289c8]">
              <MessageCircle size={24} />
            </div>
            <div>
              <h2 className="font-bold">Telegram connection</h2>
              <p className="mt-1 text-sm text-[#9992a5]">
                Connect your private Telegram chat to ELIO.
              </p>
            </div>
          </div>

          <span className={`w-fit rounded-full px-3 py-2 text-xs font-semibold ${
            connected
              ? "bg-[#eaf8f0] text-[#36966a]"
              : "bg-[#f3f1f5] text-[#938c9d]"
          }`}>
            {loading ? "Checking..." : connected ? "Connected" : "Not connected"}
          </span>
        </div>

        {connected ? (
          <>
            <div className="mt-6 rounded-xl bg-[#f7f5fb] p-4">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck size={17} className="text-[#36966a]" />
                Your Telegram chat is connected.
              </div>
              {connectedAt && (
                <p className="mt-2 text-xs text-[#9992a5]">
                  Connected {new Date(connectedAt).toLocaleString()}
                </p>
              )}
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                onClick={sendTest}
                disabled={testing || loading}
                className="flex items-center gap-2 rounded-xl bg-[#7256ed] px-4 py-3 text-sm font-semibold text-white hover:bg-[#6144d9] disabled:opacity-50"
              >
                <Send size={16} />
                {testing ? "Sending..." : "Send test notification"}
              </button>

              <button
                onClick={disconnect}
                disabled={loading}
                className="flex items-center gap-2 rounded-xl border border-[#edcbd1] px-4 py-3 text-sm font-semibold text-[#bd5368] hover:bg-[#fff6f7] disabled:opacity-50"
              >
                <Unplug size={16} /> Disconnect
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-5 text-sm leading-6 text-[#817b90]">
              Connect ELIO to your Telegram account to receive API alerts
              directly in your private chat. Each workspace has its own
              independent Telegram connection.
            </p>

            <button
              onClick={connectTelegram}
              disabled={linking || loading}
              className="mt-5 flex items-center gap-2 rounded-xl bg-[#7256ed] px-5 py-3.5 text-sm font-semibold text-white hover:bg-[#6144d9] disabled:opacity-50"
            >
              <MessageCircle size={17} />
              {linking ? "Preparing connection..." : "Connect Telegram"}
              <ExternalLink size={15} />
            </button>

            {deepLink && (
              <div className="mt-4 rounded-xl bg-[#f7f5fb] p-4">
                <p className="text-sm font-semibold">Telegram connection link</p>
                <a
                  href={deepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 block break-all text-sm text-[#7256ed] underline"
                >
                  Open ELIO on Telegram
                </a>
                <p className="mt-2 text-xs text-[#9992a5]">
                  The link expires after 10 minutes. Press Start in Telegram,
                  then refresh the connection status here.
                </p>
              </div>
            )}
          </>
        )}
      </section>

      <section className="mt-6 rounded-2xl border border-[#ebe8f1] bg-white p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-bold">Notification preferences</h2>
            <p className="mt-1 text-sm text-[#9992a5]">
              Choose the events ELIO should send to Telegram.
            </p>
          </div>
          {saving && (
            <span className="flex items-center gap-2 text-xs font-medium text-[#7256ed]">
              <RefreshCw size={14} className="animate-spin" /> Saving...
            </span>
          )}
        </div>

        <div className="mt-5 divide-y divide-[#f0edf4]">
          {options.map(option => (
            <label
              key={option.key}
              className="flex cursor-pointer items-center justify-between gap-4 py-4"
            >
              <div>
                <p className="text-sm font-semibold">{option.title}</p>
                <p className="mt-1 text-xs leading-5 text-[#9992a5]">
                  {option.description}
                </p>
              </div>

              <input
                type="checkbox"
                checked={preferences[option.key]}
                disabled={loading || saving}
                onChange={event =>
                  savePreferences({
                    ...preferences,
                    [option.key]: event.target.checked,
                  })
                }
                className="h-5 w-5 shrink-0 accent-[#7256ed]"
              />
            </label>
          ))}
        </div>

        {!connected && (
          <p className="mt-4 rounded-xl bg-[#faf8ff] p-3 text-xs leading-5 text-[#898198]">
            You can configure these preferences now. Telegram alerts will
            only be delivered after you connect your chat.
          </p>
        )}
      </section>

      <p className="mt-5 text-xs leading-5 text-[#aaa4b5]">
        Your Telegram connection is private to this workspace. ELIO never
        displays your Telegram chat ID or bot credentials in the dashboard.
      </p>
    </div>
  );
}
