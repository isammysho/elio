"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Activity, Plus, RefreshCw, Clock3, CheckCircle2,
  AlertCircle, ChevronDown, ChevronUp, Play, Power,
  Pencil, Trash2, X, ShieldAlert,
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_ELIO_API_URL;

type Endpoint = {
  id: number;
  mission_id: number;
  name: string;
  path: string;
  method: string;
  target_url: string;
  enabled: number;
};

type Check = {
  id: number;
  status_code: number | null;
  latency_ms: number;
  success: number;
  error: string | null;
  checked_at: number;
};

type Incident = {
  id: number;
  severity: string;
  title: string;
  details: string;
  status: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export default function EndpointManager({
  missionId,
  baseUrl,
}: {
  missionId: number;
  baseUrl: string;
}) {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [history, setHistory] = useState<Record<number, Check[]>>({});
  const [incidents, setIncidents] = useState<Record<number, Incident[]>>({});
  const [expanded, setExpanded] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [method, setMethod] = useState("GET");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const request = useCallback(async (url: string, options: RequestInit = {}) => {
    const token = localStorage.getItem("elio_session");
    if (!token) throw new Error("Your session has expired. Sign in again.");
    if (!API) throw new Error("ELIO API URL is not configured.");

    const response = await fetch(`${API}${url}`, {
      ...options,
      headers: {
        "X-ELIO-Session": token,
        ...(options.headers || {}),
      },
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.detail || `Request failed (${response.status}).`);
    }
    return data;
  }, []);

  const loadEndpoints = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await request(`/missions/${missionId}/endpoints`);
      setEndpoints(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load endpoints.");
    } finally {
      setLoading(false);
    }
  }, [missionId, request]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadEndpoints();
  }, [loadEndpoints]);

  function resetForm() {
    setName("");
    setPath("");
    setMethod("GET");
    setEditingId(null);
    setShowForm(false);
  }

  function startEditing(endpoint: Endpoint) {
    setName(endpoint.name);
    setPath(endpoint.path);
    setMethod(endpoint.method);
    setEditingId(endpoint.id);
    setShowForm(true);
    setMessage("");
    setError("");
  }

  async function saveEndpoint(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");

    try {
      const root = baseUrl.trim().replace(/\/+$/, "");
      const endpointPath = path.trim().startsWith("/")
        ? path.trim()
        : `/${path.trim()}`;

      const targetUrl = `${root}${endpointPath}`;

      if (editingId !== null) {
        await request(
          `/missions/${missionId}/endpoints/${editingId}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: name.trim(),
              path: endpointPath,
              method,
              target_url: targetUrl,
            }),
          },
        );
        setMessage("Endpoint updated successfully.");
      } else {
        await request(`/missions/${missionId}/endpoints`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            path: endpointPath,
            method,
            target_url: targetUrl,
          }),
        });
        setMessage("Endpoint added. Monitoring is enabled.");
      }

      resetForm();
      await loadEndpoints();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save endpoint.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEndpoint(endpoint: Endpoint) {
    setBusy(endpoint.id);
    setError("");
    setMessage("");

    try {
      await request(
        `/missions/${missionId}/endpoints/${endpoint.id}/toggle`,
        { method: "POST" },
      );
      await loadEndpoints();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update endpoint.");
    } finally {
      setBusy(null);
    }
  }

  async function deleteEndpoint(endpoint: Endpoint) {
    const confirmed = window.confirm(
      `Delete "${endpoint.name}"?\n\nThe endpoint will stop being monitored. Existing monitoring history and incident records will be retained.`,
    );

    if (!confirmed) return;

    setBusy(endpoint.id);
    setError("");
    setMessage("");

    try {
      await request(
        `/missions/${missionId}/endpoints/${endpoint.id}`,
        { method: "DELETE" },
      );

      if (expanded === endpoint.id) setExpanded(null);

      setHistory(current => {
        const next = { ...current };
        delete next[endpoint.id];
        return next;
      });

      setIncidents(current => {
        const next = { ...current };
        delete next[endpoint.id];
        return next;
      });

      setMessage("Endpoint deleted. Historical records were retained.");
      await loadEndpoints();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete endpoint.");
    } finally {
      setBusy(null);
    }
  }

  async function runCheck(endpoint: Endpoint) {
    setBusy(endpoint.id);
    setError("");
    setMessage("");

    try {
      const result = await request(
        `/missions/${missionId}/endpoints/${endpoint.id}/check`,
        { method: "POST" },
      );

      setMessage(
        `${endpoint.name}: ${result.success ? "Healthy" : "Problem detected"} · HTTP ${result.status_code ?? "N/A"} · ${Math.round(result.latency_ms)} ms`,
      );

      if (expanded === endpoint.id) {
        await Promise.all([
          loadHistory(endpoint.id),
          loadIncidents(endpoint.id),
        ]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Manual check failed.");
    } finally {
      setBusy(null);
    }
  }

  async function loadHistory(endpointId: number) {
    try {
      const data = await request(
        `/missions/${missionId}/endpoints/${endpointId}/history?limit=10`,
      );
      setHistory(current => ({ ...current, [endpointId]: data }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load history.");
    }
  }

  async function loadIncidents(endpointId: number) {
    try {
      const data = await request(
        `/missions/${missionId}/endpoints/${endpointId}/incidents`,
      );
      setIncidents(current => ({ ...current, [endpointId]: data }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load incidents.");
    }
  }

  async function toggleDetails(endpointId: number) {
    if (expanded === endpointId) {
      setExpanded(null);
      return;
    }

    setExpanded(endpointId);
    await Promise.all([
      loadHistory(endpointId),
      loadIncidents(endpointId),
    ]);
  }

  function formatDate(value: number | string | null) {
    if (!value) return "Not available";

    const date = typeof value === "number"
      ? new Date(value * 1000)
      : new Date(value);

    return Number.isNaN(date.getTime())
      ? "Unknown time"
      : date.toLocaleString();
  }

  return (
    <section className="mt-7 border-t border-[#f0edf4] pt-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-bold">Monitored endpoints</h3>
          <p className="mt-1 text-xs text-[#9992a5]">
            Manage individual API routes within this mission.
          </p>
        </div>

        <button
          onClick={() => {
            if (showForm) resetForm();
            else {
              setEditingId(null);
              setName("");
              setPath("");
              setMethod("GET");
              setShowForm(true);
            }
          }}
          className="flex shrink-0 items-center gap-2 rounded-xl bg-[#7256ed] px-3 py-2.5 text-xs font-semibold text-white"
        >
          {showForm ? <X size={15} /> : <Plus size={15} />}
          {showForm ? "Close" : "Add endpoint"}
        </button>
      </div>

      {message && (
        <div className="mt-4 rounded-xl bg-[#eaf8f0] p-3 text-xs text-[#27875f]">
          {message}
        </div>
      )}

      {error && (
        <div className="mt-4 flex gap-2 rounded-xl bg-[#fff1f2] p-3 text-xs text-[#b34e61]">
          <AlertCircle size={15} className="shrink-0" />
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={saveEndpoint}
          className="mt-5 space-y-4 rounded-2xl border border-[#eae5f2] bg-[#faf9fc] p-4"
        >
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold">
              {editingId !== null ? "Edit endpoint" : "New endpoint"}
            </p>
            <button type="button" onClick={resetForm} aria-label="Close form">
              <X size={16} className="text-[#9992a5]" />
            </button>
          </div>

          <label className="block">
            <span className="mb-2 block text-xs font-semibold">Endpoint name</span>
            <input
              required
              maxLength={100}
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="e.g. API health"
              className="w-full rounded-xl border border-[#e5e0ee] bg-white px-3 py-3 text-sm outline-none focus:border-[#927cf0]"
            />
          </label>

          <label className="block">
            <span className="mb-2 block text-xs font-semibold">Endpoint path</span>
            <input
              required
              value={path}
              onChange={e => setPath(e.target.value)}
              placeholder="/v1/status"
              className="w-full rounded-xl border border-[#e5e0ee] bg-white px-3 py-3 text-sm outline-none focus:border-[#927cf0]"
            />
            <span className="mt-1 block break-all text-[10px] text-[#9992a5]">
              Full URL: {baseUrl.replace(/\/+$/, "")}{path.startsWith("/") ? path : `/${path}`}
            </span>
          </label>

          <label className="block">
            <span className="mb-2 block text-xs font-semibold">HTTP method</span>
            <select
              value={method}
              onChange={e => setMethod(e.target.value)}
              className="w-full rounded-xl border border-[#e5e0ee] bg-white px-3 py-3 text-sm outline-none"
            >
              {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map(value => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={resetForm}
              className="flex-1 rounded-xl border border-[#e5e0ee] bg-white px-4 py-3 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              disabled={saving}
              className="flex-1 rounded-xl bg-[#7256ed] px-4 py-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              {saving
                ? "Saving..."
                : editingId !== null
                  ? "Save changes"
                  : "Add and monitor"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-8 text-center text-xs text-[#9992a5]">
          Loading endpoints...
        </div>
      ) : endpoints.length === 0 ? (
        <div className="mt-5 rounded-xl bg-[#faf9fc] p-6 text-center">
          <Activity className="mx-auto text-[#a69acb]" size={24} />
          <p className="mt-3 text-sm font-semibold">No endpoints configured</p>
          <p className="mt-1 text-xs text-[#9992a5]">
            Add an API path to start monitoring this mission.
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {endpoints.map(endpoint => (
            <div
              key={endpoint.id}
              className="overflow-hidden rounded-xl border border-[#ebe8f1]"
            >
              <div className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[#f0ebff] px-2 py-1 text-[10px] font-bold text-[#7256ed]">
                        {endpoint.method}
                      </span>
                      <p className="text-sm font-semibold">{endpoint.name}</p>
                    </div>

                    <p className="mt-2 break-all text-xs text-[#9992a5]">
                      {endpoint.path}
                    </p>

                    <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-[10px] font-semibold ${endpoint.enabled ? "bg-[#eaf8f0] text-[#27875f]" : "bg-[#f3f1f5] text-[#938c9d]"}`}>
                      {endpoint.enabled ? "Monitoring" : "Disabled"}
                    </span>
                  </div>

                  <button
                    disabled={busy === endpoint.id}
                    onClick={() => toggleEndpoint(endpoint)}
                    title={endpoint.enabled ? "Disable endpoint" : "Enable endpoint"}
                    className="rounded-lg border border-[#eae5f2] p-2 text-[#817b90] hover:bg-[#faf9fc] disabled:opacity-50"
                  >
                    <Power size={16} />
                  </button>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    disabled={!endpoint.enabled || busy === endpoint.id}
                    onClick={() => runCheck(endpoint)}
                    className="flex items-center gap-1.5 rounded-lg bg-[#f0ebff] px-3 py-2 text-[11px] font-semibold text-[#7256ed] disabled:opacity-40"
                  >
                    <Play size={13} />
                    {busy === endpoint.id ? "Checking..." : "Check now"}
                  </button>

                  <button
                    onClick={() => toggleDetails(endpoint.id)}
                    className="flex items-center gap-1.5 rounded-lg border border-[#eae5f2] px-3 py-2 text-[11px] font-semibold text-[#817b90]"
                  >
                    <Clock3 size={13} />
                    Activity
                    {expanded === endpoint.id
                      ? <ChevronUp size={13} />
                      : <ChevronDown size={13} />}
                  </button>

                  <button
                    onClick={() => startEditing(endpoint)}
                    className="flex items-center gap-1.5 rounded-lg border border-[#eae5f2] px-3 py-2 text-[11px] font-semibold text-[#817b90]"
                  >
                    <Pencil size={13} /> Edit
                  </button>

                  <button
                    disabled={busy === endpoint.id}
                    onClick={() => deleteEndpoint(endpoint)}
                    className="flex items-center gap-1.5 rounded-lg border border-[#f1dce0] px-3 py-2 text-[11px] font-semibold text-[#bd5368] disabled:opacity-50"
                  >
                    <Trash2 size={13} /> Delete
                  </button>
                </div>
              </div>

              {expanded === endpoint.id && (
                <div className="space-y-5 border-t border-[#f0edf4] bg-[#faf9fc] p-4">
                  <div>
                    <div className="mb-3 flex items-center justify-between">
                      <p className="flex items-center gap-2 text-xs font-bold">
                        <Clock3 size={14} /> Recent checks
                      </p>
                      <button
                        onClick={() => loadHistory(endpoint.id)}
                        className="text-[#7256ed]"
                        aria-label="Refresh history"
                      >
                        <RefreshCw size={13} />
                      </button>
                    </div>

                    {!history[endpoint.id] ? (
                      <p className="text-xs text-[#9992a5]">Loading history...</p>
                    ) : history[endpoint.id].length === 0 ? (
                      <p className="text-xs text-[#9992a5]">No checks recorded yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {history[endpoint.id].map(check => (
                          <div key={check.id} className="rounded-lg bg-white p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`flex items-center gap-1.5 text-xs font-semibold ${check.success ? "text-[#27875f]" : "text-[#bd5368]"}`}>
                                {check.success
                                  ? <CheckCircle2 size={14} />
                                  : <AlertCircle size={14} />}
                                {check.success ? "Healthy" : "Failed"}
                              </span>
                              <span className="text-[10px] text-[#9992a5]">
                                {formatDate(check.checked_at)}
                              </span>
                            </div>
                            <p className="mt-2 text-[11px] text-[#817b90]">
                              HTTP {check.status_code ?? "N/A"} · {Math.round(check.latency_ms)} ms
                            </p>
                            {check.error && (
                              <p className="mt-1 break-words text-[10px] text-[#bd5368]">
                                {check.error}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="mb-3 flex items-center justify-between">
                      <p className="flex items-center gap-2 text-xs font-bold">
                        <ShieldAlert size={14} /> Incidents
                      </p>
                      <button
                        onClick={() => loadIncidents(endpoint.id)}
                        className="text-[#7256ed]"
                        aria-label="Refresh incidents"
                      >
                        <RefreshCw size={13} />
                      </button>
                    </div>

                    {!incidents[endpoint.id] ? (
                      <p className="text-xs text-[#9992a5]">Loading incidents...</p>
                    ) : incidents[endpoint.id].length === 0 ? (
                      <p className="text-xs text-[#9992a5]">
                        No incidents recorded for this endpoint.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {incidents[endpoint.id].map(incident => (
                          <div key={incident.id} className="rounded-lg bg-white p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs font-semibold">{incident.title}</p>
                              <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${incident.status === "open" ? "bg-[#fff1f2] text-[#bd5368]" : "bg-[#eaf8f0] text-[#27875f]"}`}>
                                {incident.status}
                              </span>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-[#817b90]">
                              <span className="uppercase">{incident.severity}</span>
                              <span>·</span>
                              <span>{formatDate(incident.created_at)}</span>
                            </div>
                            <p className="mt-2 break-words text-[11px] text-[#817b90]">
                              {incident.details}
                            </p>
                            {incident.resolved_at && (
                              <p className="mt-2 text-[10px] text-[#27875f]">
                                Resolved: {formatDate(incident.resolved_at)}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
