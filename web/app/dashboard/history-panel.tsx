"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, Clock3, RefreshCw, Search } from "lucide-react";

const API = process.env.NEXT_PUBLIC_ELIO_API_URL;

type HistoryEvent = {
  id: number;
  mission_id: number;
  endpoint_id: number;
  event: string;
  title: string;
  message: string;
  status?: string;
  created_at: string;
  sent_at?: string | null;
  attempts?: number;
  last_error?: string | null;
  mission_name?: string;
  endpoint_name?: string;
  endpoint_path?: string;
  endpoint_method?: string;
  endpoint_url?: string;
};

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString([], {
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}

function eventLabel(event: string) {
  if (event === "incident_opened") return "Incident detected";
  if (event === "incident_resolved") return "Recovery";
  if (event === "schema_changed") return "Schema change";
  return event.replaceAll("_", " ");
}

function eventStyle(event: string) {
  if (event === "incident_opened") return "bg-[#fff0ed] text-[#c45d4c]";
  if (event === "incident_resolved") return "bg-[#eaf8f0] text-[#27875f]";
  if (event === "schema_changed") return "bg-[#f0ebff] text-[#7256ed]";
  return "bg-[#f2f1f5] text-[#817b90]";
}

export default function HistoryPanel() {
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [type, setType] = useState("all");
  const [range, setRange] = useState("all");
  const [now, setNow] = useState(0);

  async function load() {
    const token = localStorage.getItem("elio_session");
    if (!token || !API) {
      setError("Your workspace session is unavailable. Sign in again.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API}/notifications?limit=200`, {
        headers: { "X-ELIO-Session": token },
        cache: "no-store"
      });
      if (response.status === 401) {
        localStorage.removeItem("elio_session");
        localStorage.removeItem("elio_workspace");
        window.location.replace("/start");
        return;
      }
      if (!response.ok) throw new Error(`Unable to load history (HTTP ${response.status}).`);
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("ELIO returned an unexpected history response.");
      setEvents(data);
      setNow(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load history.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  const filtered = useMemo(() => {
    const cutoff = range === "24h" ? now - 86400000
      : range === "7d" ? now - 7 * 86400000
      : range === "30d" ? now - 30 * 86400000 : 0;

    return events.filter(item => {
      const matchesType = type === "all"
        || (type === "incidents" && item.event === "incident_opened")
        || (type === "recoveries" && item.event === "incident_resolved")
        || (type === "schema" && item.event === "schema_changed");
      const timestamp = new Date(item.created_at).getTime();
      return matchesType && (!cutoff || (Number.isFinite(timestamp) && timestamp >= cutoff));
    });
  }, [events, type, range, now]);

  return (
    <section>
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-medium text-[#8d8799]">Your workspace activity</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">History</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-[#8d8799]">
            A persistent record of incidents, recoveries and API schema changes detected by ELIO.
            Telegram is the delivery channel. This is your in-workspace record.
          </p>
        </div>
        <button onClick={load} disabled={loading}
          className="flex items-center justify-center gap-2 rounded-xl border border-[#e8e4ef] bg-white px-4 py-3 text-sm font-semibold text-[#625b72] disabled:opacity-50">
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} /> Refresh history
        </button>
      </div>

      <div className="mt-7 flex flex-col gap-3 rounded-2xl border border-[#ebe8f1] bg-white p-4 sm:flex-row">
        <label className="flex flex-1 items-center gap-2 rounded-xl bg-[#f8f7fb] px-3">
          <Search size={16} className="text-[#9b95a8]" />
          <select value={type} onChange={e => setType(e.target.value)}
            className="w-full bg-transparent py-3 text-sm outline-none">
            <option value="all">All event types</option>
            <option value="incidents">Incidents</option>
            <option value="recoveries">Recoveries</option>
            <option value="schema">Schema changes</option>
          </select>
        </label>
        <select value={range} onChange={e => setRange(e.target.value)}
          className="rounded-xl bg-[#f8f7fb] px-3 py-3 text-sm outline-none sm:min-w-40">
          <option value="all">All time</option>
          <option value="24h">Last 24 hours</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
        </select>
      </div>

      {error && (
        <div className="mt-5 rounded-xl border border-[#f2d5da] bg-[#fff6f7] p-4 text-sm text-[#b34e61]">{error}</div>
      )}

      <div className="mt-5 overflow-hidden rounded-2xl border border-[#ebe8f1] bg-white">
        {loading ? (
          <div className="p-12 text-center text-sm text-[#8d8799]">Loading workspace history...</div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f0ebff] text-[#8065ed]">
              <Clock3 size={22} />
            </div>
            <h2 className="mt-4 font-semibold">No matching events yet</h2>
            <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-[#9992a5]">
              When ELIO detects an incident, recovery or schema change, it will appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#f0edf4]">
            {filtered.map(item => (
              <article key={item.id} className="p-5 sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${eventStyle(item.event)}`}>
                        {eventLabel(item.event)}
                      </span>
                      <span className="text-xs text-[#aaa4b5]">{formatDate(item.created_at)}</span>
                    </div>
                    <h3 className="mt-3 font-bold">{item.title}</h3>
                    <p className="mt-2 whitespace-pre-line text-sm leading-6 text-[#817b90]">{item.message}</p>
                    <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#9992a5]">
                      {item.mission_name && <span>Mission: {item.mission_name}</span>}
                      {item.endpoint_name && <span>Endpoint: {item.endpoint_name}</span>}
                      {item.endpoint_method && item.endpoint_path && <span>{item.endpoint_method} {item.endpoint_path}</span>}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {item.event === "schema_changed" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f0ebff] px-3 py-1.5 text-xs font-semibold text-[#7256ed]">
                        <Activity size={13} /> Recorded
                      </span>
                    ) : item.status === "sent" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eaf8f0] px-3 py-1.5 text-xs font-semibold text-[#27875f]">
                        <CheckCircle2 size={13} /> Telegram sent
                      </span>
                    ) : item.status === "failed" ? (
                      <span title={item.last_error || "Delivery failed"} className="inline-flex items-center gap-1.5 rounded-full bg-[#fff0ed] px-3 py-1.5 text-xs font-semibold text-[#c45d4c]">
                        <AlertTriangle size={13} /> Delivery failed
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fff5e9] px-3 py-1.5 text-xs font-semibold text-[#b67a3f]">
                        <Clock3 size={13} /> {item.status || "Pending"}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-[#aaa4b5]">{filtered.length} of {events.length} recorded events</p>
    </section>
  );
}
