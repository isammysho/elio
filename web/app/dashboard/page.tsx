/* eslint-disable react-hooks/set-state-in-effect, react/no-unescaped-entities */
"use client";

import ElioLogo from "../components/ElioLogo";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import NotificationsPanel from "./notifications-panel";
import HistoryPanel from "./history-panel";
import EndpointManager from "./endpoint-manager";
import {
  Activity, AlertCircle, ArrowRight, Bell, CheckCircle2,
  ChevronRight, CirclePlus, Clock3, Command, Copy, Gauge,
  KeyRound, LayoutDashboard, LogOut, Plus, RefreshCw,
  Server, Settings, ShieldCheck, X, Zap, History, Menu
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_ELIO_API_URL;
const REQUEST_TIMEOUT = 12000;

type Workspace = { id: number; name: string };
type Mission = {
  id: number;
  name: string;
  target_url: string;
  interval_minutes: number;
  enabled: number;
  created_at: string;
};

async function apiRequest(path: string, token: string, options: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        ...(options.headers || {}),
        "X-ELIO-Session": token,
      },
      cache: "no-store",
      signal: controller.signal,
    });
    return response;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("ELIO took too long to respond. Check your connection and try again.");
    }
    throw new Error("Unable to reach ELIO. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
  }
}

export default function DashboardPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [activeMonitors, setActiveMonitors] = useState(0);
  const [monitoringCadence, setMonitoringCadence] = useState("—");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [section, setSection] = useState<"overview" | "missions" | "history" | "notifications" | "settings">("overview");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [missionName, setMissionName] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [interval, setInterval] = useState("5");
  const [saving, setSaving] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [showRotation, setShowRotation] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selectedMission, setSelectedMission] = useState<Mission | null>(null);
  const [editingMission, setEditingMission] = useState(false);
  const [editName, setEditName] = useState("");
  const [editUrl, setEditUrl] = useState("");
  const [editInterval, setEditInterval] = useState("5");
  const [missionSaving, setMissionSaving] = useState(false);
  const [deletingMission, setDeletingMission] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [workspaceNameDraft, setWorkspaceNameDraft] = useState("");
  const [workspaceSaving, setWorkspaceSaving] = useState(false);
  const [workspaceMessage, setWorkspaceMessage] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [recoveryPhrase, setRecoveryPhrase] = useState("");
  const [recoveryGenerating, setRecoveryGenerating] = useState(false);
  const [recoveryCopied, setRecoveryCopied] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryError, setRecoveryError] = useState("");

  const getSession = () =>
    typeof window !== "undefined" ? localStorage.getItem("elio_session") : null;

  const logout = useCallback(async () => {
    const token = getSession();

    try {
      if (token && API) {
        await fetch(`${API}/workspaces/logout`, {
          method: "POST",
          headers: { "X-ELIO-Session": token },
          cache: "no-store",
        });
      }
    } catch {
      // Clear local credentials even if the server cannot be reached.
    } finally {
      localStorage.removeItem("elio_session");
      localStorage.removeItem("elio_workspace");
      window.location.replace("/start?logged_out=1");
    }
  }, []);

  const loadMissions = useCallback(async (token: string) => {
    if (!API) throw new Error("ELIO API URL is not configured.");

    const response = await apiRequest("/missions", token);

    if (response.status === 401) {
      logout();
      throw new Error("Your session has expired. Please sign in again.");
    }

    if (!response.ok) {
      throw new Error(`ELIO could not load your missions (HTTP ${response.status}).`);
    }

    const data = await response.json();
    if (!Array.isArray(data)) {
      throw new Error("ELIO returned an unexpected missions response.");
    }

    setMissions(data);
  }, [logout]);

  const refreshMissions = async () => {
    const token = getSession();
    if (!token) return logout();

    setLoading(true);
    setError("");

    try {
      await loadMissions(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load ELIO.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const token = getSession();
    const storedWorkspace = localStorage.getItem("elio_workspace");

    if (!token || !storedWorkspace) {
      router.replace("/start");
      return;
    }

    const sessionToken: string = token;

    try {
      setWorkspace(JSON.parse(storedWorkspace));
    } catch {
      logout();
      return;
    }

    let cancelled = false;

    async function load() {
      try {
        await loadMissions(sessionToken);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load ELIO.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [loadMissions, logout, router]);

  useEffect(() => {
    let cancelled = false;

    async function loadMonitoringMetrics() {
      const token = getSession();
      if (!token) return;

      try {
        const activeMissions = missions.filter(m => Boolean(m.enabled));
        const endpointLists = await Promise.all(
          activeMissions.map(async mission => {
            const response = await apiRequest(`/missions/${mission.id}/endpoints`, token);
            if (!response.ok) throw new Error("Could not load endpoint metrics.");
            return response.json();
          })
        );

        if (cancelled) return;

        const count = endpointLists.reduce(
          (total, endpoints) =>
            total + endpoints.filter((endpoint: { enabled: number }) => Boolean(endpoint.enabled)).length,
          0
        );

        const intervals = [...new Set(activeMissions.map(m => m.interval_minutes))];

        setActiveMonitors(count);
        setMonitoringCadence(
          intervals.length === 0 ? "—" :
          intervals.length === 1 ? `${intervals[0]} min` : "Mixed"
        );
      } catch {
        if (!cancelled) {
          setActiveMonitors(0);
          setMonitoringCadence("—");
        }
      }
    }

    loadMonitoringMetrics();
    return () => { cancelled = true; };
  }, [missions]);

  async function createMission(event: React.FormEvent) {
    event.preventDefault();
    const token = getSession();
    if (!token) return logout();

    setSaving(true);
    setError("");

    try {
      const response = await apiRequest("/missions", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: missionName.trim(),
          target_url: targetUrl.trim(),
          interval_minutes: Number(interval),
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Mission creation failed.");

      setShowCreate(false);
      setMissionName("");
      setTargetUrl("");
      setInterval("5");
      await loadMissions(token);
      setSuccessMessage(
        "Mission successfully created. Open Your Missions, select your mission, and add the API endpoint you want ELIO to monitor."
      );
      window.setTimeout(() => setSuccessMessage(""), 6000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create mission.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleMission(mission: Mission) {
    const token = getSession();
    if (!token) return logout();

    try {
      const response = await apiRequest(`/missions/${mission.id}/toggle`, token, {
        method: "POST",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Could not update mission.");

      await loadMissions(token);
      setSelectedMission({ ...mission, enabled: data.enabled ? 1 : 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update mission.");
    }
  }

  function openMission(mission: Mission) {
    setSelectedMission(mission);
    setEditingMission(false);
    setEditName(mission.name);
    setEditUrl(mission.target_url);
    setEditInterval(String(mission.interval_minutes));
  }

  async function saveMission(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedMission) return;

    const token = getSession();
    if (!token) return logout();

    setMissionSaving(true);
    setError("");

    try {
      const response = await apiRequest(`/missions/${selectedMission.id}`, token, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          target_url: editUrl.trim(),
          interval_minutes: Number(editInterval),
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Mission update failed.");

      await loadMissions(token);
      setSelectedMission(data);
      setEditingMission(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update mission.");
    } finally {
      setMissionSaving(false);
    }
  }

  async function deleteMission() {
    if (!selectedMission) return;

    const token = getSession();
    if (!token) return logout();

    setDeletingMission(true);
    setError("");

    try {
      const response = await apiRequest(`/missions/${selectedMission.id}`, token, {
        method: "DELETE",
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || "Could not delete mission.");
      }

      setShowDeleteConfirm(false);
      setSelectedMission(null);
      setEditingMission(false);
      await loadMissions(token);
      setSuccessMessage("Mission deleted successfully. Its endpoints and monitoring history have also been removed.");
      window.setTimeout(() => setSuccessMessage(""), 6000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete mission.");
    } finally {
      setDeletingMission(false);
    }
  }

  async function saveWorkspaceName(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = getSession();
    if (!token) return logout();

    setWorkspaceSaving(true);
    setWorkspaceMessage("");
    setWorkspaceError("");

    try {
      const response = await apiRequest("/workspaces/me", token, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: workspaceNameDraft.trim() }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || "Could not update workspace name.");
      }

      const updated = {
        id: data.workspace_id,
        name: data.workspace_name,
      };

      setWorkspace(updated);
      localStorage.setItem("elio_workspace", JSON.stringify(updated));
      setWorkspaceNameDraft(data.workspace_name);
      setWorkspaceMessage("Workspace name updated.");
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Could not update workspace name."
      );
    } finally {
      setWorkspaceSaving(false);
    }
  }

  async function rotateCode() {
    const token = getSession();
    if (!token) return logout();

    setRotating(true);
    setError("");

    try {
      const response = await apiRequest("/workspaces/rotate-access-code", token, {
        method: "POST",
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "ELIO key regeneration failed.");

      setNewCode(data.new_access_code);
      setCopied(false);
      setShowRotation(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not regenerate ELIO key.");
    } finally {
      setRotating(false);
    }
  }

  async function generateRecoveryPhrase() {
    const token = getSession();
    if (!token) return logout();

    setRecoveryGenerating(true);
    setRecoveryMessage("");
    setRecoveryError("");
    setRecoveryPhrase("");

    try {
      const response = await apiRequest("/workspaces/recovery/rotate", token, {
        method: "POST",
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || "Could not generate recovery phrase.");
      }

      setRecoveryPhrase(data.recovery_phrase);
      setRecoveryMessage("New recovery phrase generated. Save it securely now.");
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : "Could not generate recovery phrase."
      );
    } finally {
      setRecoveryGenerating(false);
    }
  }

  async function copyRecoveryPhrase() {
    try {
      await navigator.clipboard.writeText(recoveryPhrase);
      setRecoveryCopied(true);
      window.setTimeout(() => setRecoveryCopied(false), 1800);
    } catch {
      setRecoveryError("Clipboard access failed. Select and copy the phrase manually.");
    }
  }

  async function copyNewCode() {
    try {
      await navigator.clipboard.writeText(newCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Clipboard access failed. Select and copy your ELIO key manually.");
    }
  }

  function finishRotation() {
    setShowRotation(false);
    setNewCode("");
    localStorage.removeItem("elio_session");
    localStorage.removeItem("elio_workspace");
    router.replace("/start");
  }

  const nav = [
    { id: "overview" as const, label: "Overview", icon: LayoutDashboard },
    { id: "missions" as const, label: "API missions", icon: Server },
    { id: "history" as const, label: "History", icon: History },
    { id: "notifications" as const, label: "Notifications", icon: Bell },
    { id: "settings" as const, label: "Settings", icon: Settings },
  ];

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#faf8ff]">
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl bg-[#7256ed] text-white">
            <ElioLogo size={48} />
          </div>
          <p className="text-sm font-medium text-[#817894]">Waking up ELIO...</p>
          <p className="mt-2 text-xs text-[#aaa4b5]">Connecting to your workspace</p>
        </div>
      </main>
    );
  }

  return (
    <main className="elio-dashboard min-h-screen bg-[#fffaf5] text-[#29243b]">
      <aside className="elio-sidebar fixed inset-y-0 left-0 z-20 hidden w-[258px] flex-col overflow-y-auto overscroll-contain border-r border-[#eee9e4] bg-[#fffdf9] px-5 py-6 lg:flex">
        <button onClick={() => router.push("/")} className="flex shrink-0 items-center px-1 py-1">
          <span className="flex items-center gap-2">
            <ElioLogo size={40} />
            <span className="text-[23px] font-extrabold tracking-[-1.5px] text-[#25213b]">elio</span>
          </span>
        </button>

        <p className="mt-10 shrink-0 px-3 text-[10px] font-bold tracking-[0.17em] text-[#a39bad]">YOUR SPACE</p>
        <div className="mt-3 flex shrink-0 items-center gap-3 rounded-2xl border border-[#eee8ff] bg-[#f8f5ff] p-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e9e2ff] text-[#7256ed]">
            <Command size={18} />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-[#332b49]">{workspace?.name || "My workspace"}</p>
            <p className="mt-0.5 text-xs text-[#9b95a8]">Personal workspace</p>
          </div>
        </div>

        <p className="mb-3 mt-10 shrink-0 px-3 text-[10px] font-bold tracking-[0.17em] text-[#a39bad]">YOUR AGENT</p>
        <nav className="shrink-0 space-y-1">
          {nav.map(item => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button key={item.id} onClick={() => setSection(item.id)}
                className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 text-[13px] font-semibold transition-all ${active ? "bg-[#eee8ff] text-[#6849d8]" : "text-[#777187] hover:bg-[#f8f6fb] hover:text-[#403858]"}`}>
                <Icon size={18} strokeWidth={active ? 2.3 : 1.8} />
                {item.label}
                {active && <ChevronRight className="ml-auto" size={16} />}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto min-h-6 flex-1" />

        <div className="mt-6 shrink-0 rounded-2xl border border-[#eee8ff] bg-[#f7f4ff] p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#7256ed]">
            <ShieldCheck size={17} /> Private workspace
          </div>
          <p className="mt-2 text-xs leading-5 text-[#898198]">
            Your monitoring data belongs to this workspace.
          </p>
        </div>

        <button onClick={logout} className="mt-4 flex min-h-[46px] shrink-0 items-center gap-3 rounded-xl px-3 text-sm font-semibold text-[#8d8799] transition hover:bg-[#fff1f2] hover:text-[#d45d72]">
          <LogOut size={17} /> Log out
        </button>
      </aside>

      <div className="lg:pl-[258px]">
        <header className="sticky top-0 z-40 flex min-h-[76px] items-center justify-between border-b border-[#eee9e4] bg-[#fffdf9]/95 px-4 backdrop-blur-xl sm:px-7 lg:px-9">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setMobileNavOpen(v => !v)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#eae5f0] bg-white text-[#6f6681] transition hover:border-[#d9cff7] hover:text-[#7256ed] lg:hidden"
              aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={mobileNavOpen}
            >
              {mobileNavOpen ? <X size={21} /> : <Menu size={21} />}
            </button>

            <button onClick={() => router.push("/")} className="flex shrink-0 items-center gap-2 lg:hidden" aria-label="ELIO home">
              <ElioLogo size={35} />
              <span className="text-[22px] font-extrabold tracking-[-1.4px] text-[#25213b]">elio</span>
            </button>

            <div className="hidden min-w-0 lg:block">

              <h2 className="mt-1 truncate text-[19px] font-bold tracking-tight text-[#29243b]">
                {section === "overview" ? "Overview" : section === "missions" ? "API missions" : section === "history" ? "History" : section === "notifications" ? "Notifications" : "Settings"}
              </h2>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <span className="hidden items-center gap-2 rounded-full border border-[#e9e4f0] bg-white px-3.5 py-2 text-xs font-semibold text-[#746c82] md:flex">
              <span className="h-2 w-2 rounded-full bg-[#8c79e8]" /> Private workspace
            </span>
            <button onClick={refreshMissions} className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#eae5f0] bg-white text-[#817b90] transition hover:border-[#d9cff7] hover:text-[#7256ed]" aria-label="Refresh">
              <RefreshCw size={18} />
            </button>
            <button onClick={logout} className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#eae5f0] bg-white text-[#817b90] transition hover:border-[#f0d5da] hover:text-[#d45d72] lg:hidden" aria-label="Log out">
              <LogOut size={18} />
            </button>
          </div>
        </header>

        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 bg-[#211b35]/40 backdrop-blur-[2px] lg:hidden" onClick={() => setMobileNavOpen(false)}>
            <nav
              onClick={e => e.stopPropagation()}
              className="elio-mobile-drawer absolute inset-y-0 left-0 flex w-[min(86vw,340px)] flex-col overflow-y-auto overscroll-contain border-r border-[#eee9e4] bg-[#fffdf9] px-5 pb-6 pt-5 shadow-2xl"
              aria-label="Workspace navigation"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-[#f0ecf2] pb-5">
                <button onClick={() => { router.push("/"); setMobileNavOpen(false); }} className="flex items-center gap-2">
                  <ElioLogo size={39} />
                  <span className="text-[24px] font-extrabold tracking-[-1.5px] text-[#25213b]">elio</span>
                </button>
                <button onClick={() => setMobileNavOpen(false)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#eae5f0] bg-white text-[#817b90]" aria-label="Close menu">
                  <X size={20} />
                </button>
              </div>

              <div className="mt-6 shrink-0 rounded-2xl border border-[#eee8ff] bg-[#f8f5ff] p-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e9e2ff] text-[#7256ed]">
                    <Command size={18} />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-[#332b49]">{workspace?.name || "My workspace"}</p>
                    <p className="mt-0.5 text-xs text-[#91899f]">Your private workspace</p>
                  </div>
                </div>
              </div>

              <p className="mb-3 mt-8 shrink-0 px-2 text-[10px] font-bold tracking-[0.17em] text-[#a39bad]">YOUR AGENT</p>
              <div className="shrink-0 space-y-1">
                {nav.map(item => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button key={item.id} onClick={() => { setSection(item.id); setMobileNavOpen(false); }}
                      className={`flex min-h-[50px] w-full items-center gap-3 rounded-xl px-3.5 text-[14px] font-semibold transition ${active ? "bg-[#eee8ff] text-[#6849d8]" : "text-[#6f687e] hover:bg-[#f8f6fb]"}`}>
                      <Icon size={19} strokeWidth={active ? 2.3 : 1.8} />
                      {item.label}
                      {active && <ChevronRight className="ml-auto" size={17} />}
                    </button>
                  );
                })}
              </div>

              <div className="mt-auto min-h-6 flex-1" />
              <div className="mt-7 shrink-0 rounded-2xl bg-[#f7f4ff] p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-[#7256ed]">
                  <ShieldCheck size={17} /> Private by design
                </div>
                <p className="mt-2 text-xs leading-5 text-[#898198]">Your monitoring data stays within your ELIO workspace.</p>
              </div>
              <button onClick={logout} className="mt-4 flex min-h-[48px] shrink-0 items-center gap-3 rounded-xl px-3.5 text-sm font-semibold text-[#bd5368] hover:bg-[#fff1f2]">
                <LogOut size={18} /> Log out
              </button>
            </nav>
          </div>
        )}

        <div className="elio-dashboard-content mx-auto max-w-[1440px] px-5 py-7 sm:px-9 sm:py-10">
          {successMessage && (
            <div className="fixed right-5 top-5 z-[60] flex w-[calc(100%-2.5rem)] max-w-md items-start gap-3 rounded-2xl border border-[#ccebd9] bg-white p-4 shadow-xl shadow-[#211b35]/10">
              <CheckCircle2 className="mt-0.5 shrink-0 text-[#36a574]" size={21} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-[#267b52]">{successMessage.startsWith("Mission deleted") ? "Mission deleted successfully" : "Mission successfully created"}</p>
                {!successMessage.startsWith("Mission deleted") && (
                  <p className="mt-1 text-xs leading-5 text-[#817b90]">
                    Open Your Missions, select your mission, and add the API endpoint you want ELIO to monitor.
                  </p>
                )}
              </div>
              <button onClick={() => setSuccessMessage("")} className="shrink-0 rounded-lg p-1 text-[#8d8799] hover:bg-[#f5f3f8]" aria-label="Dismiss notification">
                <X size={16} />
              </button>
            </div>
          )}

          {error && (
            <div className="mb-6 flex items-start gap-3 rounded-xl border border-[#f2d5da] bg-[#fff6f7] p-4 text-sm text-[#b34e61]">
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
              <span>{error}</span>
              <button onClick={() => setError("")} className="ml-auto"><X size={16} /></button>
            </div>
          )}

          {section === "overview" && (
            <>
              <section className="elio-welcome">
                <div className="elio-welcome-copy">
                  <p className="elio-eyebrow"><span /> YOUR PERSONAL API AGENT</p>
                  <h1 className="elio-page-title">Hey, I'm ELIO.</h1>
                  <p className="elio-welcome-description">
                    I keep an eye on your APIs, investigate unusual behaviour and bring important changes to your attention. You focus on building. I'll take care of the watch.
                  </p>
                </div>
                <button onClick={() => setShowCreate(true)} className="elio-primary-action">
                  <Plus size={18} /> Add API mission
                </button>
              </section>

              <div className="elio-metrics-grid mt-7 grid grid-cols-2 gap-3 sm:mt-9 sm:gap-4 xl:grid-cols-4">
                {[
                  { label: "API missions", value: missions.length, icon: Server, color: "#7256ed", bg: "#f0ebff" },
                  { label: "Active monitors", value: activeMonitors, icon: Activity, color: "#299b70", bg: "#eaf8f0" },
                  { label: "Monitoring cadence", value: monitoringCadence, icon: Clock3, color: "#d18a4c", bg: "#fff5e9" },
                  { label: "Agent activity", value: activeMonitors > 0 ? "Watching" : "Standby", icon: Zap, color: "#438dc8", bg: "#eaf5ff" },
                ].map(card => {
                  const Icon = card.icon;
                  return (
                    <div key={card.label} className="elio-metric-card rounded-2xl border border-[#eee9e4] bg-white p-4 shadow-[0_3px_16px_rgba(45,35,80,0.025)] transition-shadow hover:shadow-[0_8px_25px_rgba(45,35,80,0.055)] sm:p-5">
                      <div className="flex items-center justify-between">
                        <p className="elio-metric-label">{card.label}</p>
                        <span className="flex h-11 w-11 items-center justify-center rounded-xl" style={{ color: card.color, background: card.bg }}>
                          <Icon size={21} />
                        </span>
                      </div>
                      <p className="elio-metric-value">{card.value}</p>
                    </div>
                  );
                })}
              </div>

              <div className="mt-9 grid gap-6 xl:grid-cols-[1.5fr_0.8fr]">
                <div className="overflow-hidden rounded-2xl border border-[#ebe8f1] bg-white">
                  <div className="flex items-center justify-between border-b border-[#f0edf4] px-5 py-5 sm:px-6">
                    <div>
                      <h2 className="font-bold">Your API missions</h2>
                      <p className="mt-1 text-xs text-[#9b95a8]">The services ELIO is watching.</p>
                    </div>
                    <button onClick={() => setSection("missions")} className="text-xs font-semibold text-[#7256ed]">View all <ArrowRight className="ml-1 inline" size={14} /></button>
                  </div>
                  {missions.length === 0 ? (
                    <div className="px-6 py-14 text-center">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f0ebff] text-[#8065ed]"><Gauge size={23} /></div>
                      <h3 className="mt-4 font-semibold">Let's give me something to watch.</h3>
                      <p className="mt-2 text-sm leading-6 text-[#9992a5]">Create an API mission, then add the endpoints you want monitored. ELIO starts checking once an endpoint is enabled.</p>
                      <button onClick={() => setShowCreate(true)} className="mt-5 rounded-xl bg-[#7256ed] px-4 py-3 text-sm font-semibold text-white"><CirclePlus className="mr-2 inline" size={16} /> Add your first API</button>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#f2eff6]">
                      {missions.slice(0, 5).map(m => (
                        <div key={m.id} className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#f0ebff] text-[#8065ed]"><Server size={18} /></div>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold">{m.name}</p>
                              <p className="mt-1 truncate text-xs text-[#9b95a8]">{m.target_url}</p>
                            </div>
                          </div>
                          <span className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold ${m.enabled ? "bg-[#eaf8f0] text-[#36966a]" : "bg-[#f3f1f5] text-[#938c9d]"}`}>
                            {m.enabled ? "Monitoring" : "Paused"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="relative overflow-hidden rounded-2xl border border-[#eae3fa] bg-gradient-to-br from-[#f4efff] via-[#fbf8ff] to-[#fff8f1] p-6">
                  <div className="absolute -right-10 -top-10 h-36 w-36 rounded-full border border-[#ded3ff]/70" />
                  <div className="absolute -right-4 -top-4 h-24 w-24 rounded-full border border-[#ded3ff]/60" />
                  <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-sm">
                    <ElioLogo size={44} />
                  </div>
                  <p className="relative mt-5 text-[10px] font-bold tracking-[0.15em] text-[#8068d9]">ELIO · PERSONAL AGENT</p>
                  <h2 className="relative mt-2 text-xl font-bold">I'm here and keeping watch.</h2>
                  <p className="mt-2 text-sm leading-6 text-[#8d8799]">
                    Add your first API mission and configure its endpoints. I'll monitor availability, response times and changes, then help you investigate issues.
                  </p>
                  <div className="relative mt-6 space-y-4 border-t border-[#e9e2f4] pt-5">
                    <div className="flex items-center gap-3 text-sm"><CheckCircle2 className="text-[#3ca574]" size={17} /> Workspace secured</div>
                    <div className="flex items-center gap-3 text-sm"><CheckCircle2 className="text-[#3ca574]" size={17} /> ELIO key authentication</div>
                    <div className="flex items-center gap-3 text-sm"><CheckCircle2 className="text-[#3ca574]" size={17} /> Monitoring service connected</div>
                  </div>
                </div>
              </div>
            </>
          )}

          {section === "missions" && (
            <>
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                <div>
                  <h1 className="elio-page-title text-4xl tracking-tight">API missions</h1>
                  <p className="mt-2 text-sm text-[#8d8799]">Manage the APIs ELIO monitors for you.</p>
                </div>
                <button onClick={() => setShowCreate(true)} className="flex items-center justify-center gap-2 rounded-xl bg-[#7256ed] px-5 py-3.5 text-sm font-semibold text-white"><Plus size={18} /> Add API mission</button>
              </div>
              <div className="mt-8 overflow-hidden rounded-2xl border border-[#ebe8f1] bg-white">
                {missions.length === 0 ? (
                  <div className="p-12 text-center text-sm text-[#8d8799]">No API missions created yet.</div>
                ) : missions.map(m => (
                  <button key={m.id} onClick={() => openMission(m)} className="flex w-full flex-col justify-between gap-4 border-b border-[#f0edf4] p-5 text-left transition hover:bg-[#faf9ff] last:border-0 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#f0ebff] text-[#8065ed]"><Server size={19} /></div>
                      <div className="min-w-0">
                        <p className="font-semibold">{m.name}</p>
                        <p className="mt-1 break-all text-xs text-[#9992a5]">{m.target_url}</p>
                        <p className="mt-1 text-xs text-[#aaa4b5]">Every {m.interval_minutes} minutes</p>
                      </div>
                    </div>
                    <span className={`w-fit rounded-full px-3 py-1.5 text-xs font-semibold ${m.enabled ? "bg-[#eaf8f0] text-[#36966a]" : "bg-[#f3f1f5] text-[#938c9d]"}`}>{m.enabled ? "Monitoring" : "Paused"}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {section === "history" && <HistoryPanel />}

          {section === "notifications" && <NotificationsPanel />}

          {section === "settings" && (
            <>
              <h1 className="elio-page-title text-4xl tracking-tight">Settings</h1>
              <p className="mt-2 text-sm text-[#8d8799]">Manage your ELIO workspace and account security.</p>

              <div className="elio-settings-stack mt-8 max-w-3xl space-y-6">

                <div className="rounded-2xl border border-[#ebe8f1] bg-white p-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f0ebff] text-[#8065ed]"><Command size={19} /></div>
                    <div><h2 className="font-bold">Workspace</h2><p className="text-xs text-[#9992a5]">Your personal ELIO account</p></div>
                  </div>
                  <form onSubmit={saveWorkspaceName} className="mt-6">
                    <label className="block">
                      <span className="mb-2 block text-xs font-semibold text-[#9992a5]">
                        Workspace name
                      </span>
                      <input
                        required
                        minLength={2}
                        maxLength={60}
                        value={workspaceNameDraft}
                        onChange={e => setWorkspaceNameDraft(e.target.value)}
                        placeholder={workspace?.name || "My workspace"}
                        className="w-full rounded-xl border border-[#e5e0ee] bg-[#faf9fc] px-4 py-3 text-sm outline-none focus:border-[#927cf0]"
                      />
                    </label>
                    {workspaceMessage && (
                      <p className="mt-2 text-xs text-[#27875f]">{workspaceMessage}</p>
                    )}
                    {workspaceError && (
                      <p className="mt-2 text-xs text-[#bd5368]">{workspaceError}</p>
                    )}
                    <button
                      type="submit"
                      disabled={workspaceSaving || workspaceNameDraft.trim().length < 2}
                      className="mt-3 rounded-xl bg-[#7256ed] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {workspaceSaving ? "Saving..." : "Save workspace name"}
                    </button>
                  </form>
                </div>

                <div className="rounded-2xl border border-[#ebe8f1] bg-white p-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#fff1e8] text-[#d18a4c]"><KeyRound size={19} /></div>
                    <div><h2 className="font-bold">ELIO key</h2><p className="text-xs text-[#9992a5]">Your personal credential for signing into ELIO</p></div>
                  </div>
                  <p className="mt-5 text-sm leading-6 text-[#817b90]">
                    If you believe your ELIO key has been compromised, generate a new one immediately. Your old key will stop working and all active sessions will be revoked.
                  </p>
                  <button onClick={rotateCode} disabled={rotating} className="mt-5 flex items-center gap-2 rounded-xl border border-[#edcbd1] px-4 py-3 text-sm font-semibold text-[#bd5368] hover:bg-[#fff6f7] disabled:opacity-50">
                    <RefreshCw size={16} /> {rotating ? "Generating new key..." : "Generate new ELIO key"}
                  </button>
                </div>

                <div className="rounded-2xl border border-[#ebe8f1] bg-white p-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#eaf8f1] text-[#398568]"><ShieldCheck size={19} /></div>
                    <div>
                      <h2 className="font-bold">Recovery phrase</h2>
                      <p className="text-xs text-[#9992a5]">Your backup method if you lose your ELIO Key</p>
                    </div>
                  </div>

                  <p className="mt-5 text-sm leading-6 text-[#817b90]">
                    Generate a recovery phrase and keep it somewhere secure. You can use it to replace a lost ELIO Key. It is shown only once, so save it before leaving this page.
                  </p>

                  {recoveryPhrase && (
                    <div className="mt-5 rounded-xl border border-[#d9eee5] bg-[#f4fbf7] p-4">
                      <p className="mb-2 text-xs font-bold tracking-widest text-[#398568]">
                        YOUR NEW RECOVERY PHRASE
                      </p>
                      <p className="break-all font-mono text-sm font-bold leading-7 text-[#285e4b]">
                        {recoveryPhrase}
                      </p>
                      <button
                        onClick={copyRecoveryPhrase}
                        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-[#d5e9df] bg-white px-3 py-3 text-sm font-semibold text-[#285e4b]"
                      >
                        <Copy size={16} />
                        {recoveryCopied ? "Copied" : "Copy recovery phrase"}
                      </button>
                    </div>
                  )}

                  {recoveryMessage && (
                    <p className="mt-3 text-xs leading-5 text-[#27875f]">{recoveryMessage}</p>
                  )}
                  {recoveryError && (
                    <p className="mt-3 text-xs leading-5 text-[#bd5368]">{recoveryError}</p>
                  )}

                  <button
                    onClick={generateRecoveryPhrase}
                    disabled={recoveryGenerating}
                    className="mt-5 flex items-center gap-2 rounded-xl border border-[#d9eee5] px-4 py-3 text-sm font-semibold text-[#398568] hover:bg-[#f4fbf7] disabled:opacity-50"
                  >
                    <RefreshCw size={16} />
                    {recoveryGenerating ? "Generating phrase..." : recoveryPhrase ? "Replace recovery phrase" : "Generate recovery phrase"}
                  </button>
                  <p className="mt-3 text-xs leading-5 text-[#a19aaa]">
                    Replacing the phrase immediately invalidates your previous recovery phrase.
                  </p>
                </div>

                <div className="rounded-2xl border border-[#ebe8f1] bg-white p-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f1eff4] text-[#817b90]"><LogOut size={18} /></div>
                    <div><h2 className="font-bold">Sign out</h2><p className="text-xs text-[#9992a5]">End this browser session</p></div>
                  </div>
                  <button onClick={logout} className="mt-5 rounded-xl border border-[#e8e4ed] px-4 py-3 text-sm font-semibold hover:bg-[#faf9fc]">Log out of ELIO</button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#211b35]/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl">
            <div className="flex items-center justify-between">
              <div><p className="text-xs font-bold tracking-widest text-[#8065ed]">NEW MONITOR</p><h2 className="mt-2 text-2xl font-bold">Add an API mission</h2></div>
              <button onClick={() => setShowCreate(false)} className="rounded-xl p-2 text-[#8d8799] hover:bg-[#f5f3f8]"><X size={19} /></button>
            </div>
            <form onSubmit={createMission} className="mt-7 space-y-5">
              <label className="block"><span className="mb-2 block text-sm font-semibold">Mission name</span><input required minLength={2} maxLength={100} value={missionName} onChange={e => setMissionName(e.target.value)} placeholder="e.g. Production API" className="w-full rounded-xl border border-[#e5e0ee] px-4 py-3.5 outline-none focus:border-[#927cf0]" /></label>
              <label className="block"><span className="mb-2 block text-sm font-semibold">Base URL</span><input required type="url" value={targetUrl} onChange={e => setTargetUrl(e.target.value)} placeholder="https://api.example.com" className="w-full rounded-xl border border-[#e5e0ee] px-4 py-3.5 outline-none focus:border-[#927cf0]" /></label>
              <label className="block"><span className="mb-2 block text-sm font-semibold">Monitoring interval</span><select value={interval} onChange={e => setInterval(e.target.value)} className="w-full rounded-xl border border-[#e5e0ee] bg-white px-4 py-3.5 outline-none focus:border-[#927cf0]"><option value="1">Every 1 minute</option><option value="5">Every 5 minutes</option><option value="10">Every 10 minutes</option><option value="15">Every 15 minutes</option><option value="30">Every 30 minutes</option><option value="60">Every hour</option></select></label>
              <button disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#7256ed] px-5 py-4 font-semibold text-white disabled:opacity-50">{saving ? "Creating..." : "Create mission"} <ArrowRight size={17} /></button>
            </form>
          </div>
        </div>
      )}

      {selectedMission && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#211b35]/45 p-4 backdrop-blur-sm">
          <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold tracking-widest text-[#8065ed]">API MISSION</p>
                <h2 className="mt-2 text-2xl font-bold">{selectedMission.name}</h2>
                <p className="mt-2 break-all text-sm text-[#8d8799]">{selectedMission.target_url}</p>
              </div>
              <button onClick={() => setSelectedMission(null)} className="rounded-xl p-2 text-[#8d8799] hover:bg-[#f5f3f8]" aria-label="Close mission details">
                <X size={19} />
              </button>
            </div>

            {editingMission ? (
              <form onSubmit={saveMission} className="mt-7 space-y-5">
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold">API mission name</span>
                  <input required minLength={2} maxLength={100} value={editName} onChange={e => setEditName(e.target.value)} className="w-full rounded-xl border border-[#e5e0ee] px-4 py-3 outline-none focus:border-[#927cf0]" />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold">Base URL (API root)</span>
                  <input required type="url" value={editUrl} onChange={e => setEditUrl(e.target.value)} className="w-full rounded-xl border border-[#e5e0ee] px-4 py-3 outline-none focus:border-[#927cf0]" />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold">Monitoring interval</span>
                  <select value={editInterval} onChange={e => setEditInterval(e.target.value)} className="w-full rounded-xl border border-[#e5e0ee] bg-white px-4 py-3 outline-none">
                    <option value="1">Every 1 minute</option>
                    <option value="5">Every 5 minutes</option>
                    <option value="10">Every 10 minutes</option>
                    <option value="15">Every 15 minutes</option>
                    <option value="30">Every 30 minutes</option>
                    <option value="60">Every hour</option>
                  </select>
                </label>
                <div className="flex gap-3">
                  <button type="button" onClick={() => setEditingMission(false)} className="flex-1 rounded-xl border border-[#e5e0ee] px-4 py-3 text-sm font-semibold">Cancel</button>
                  <button disabled={missionSaving} className="flex-1 rounded-xl bg-[#7256ed] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">
                    {missionSaving ? "Saving..." : "Save changes"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <EndpointManager
                  missionId={selectedMission.id}
                  baseUrl={selectedMission.target_url}
                />
                <div className="mt-7 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-[#f8f7fb] p-4">
                    <p className="text-xs text-[#9992a5]">Status</p>
                    <p className="mt-1 font-semibold">
                      {!selectedMission.enabled
                        ? "Paused"
                        : activeMonitors > 0
                          ? "Monitoring"
                          : "Awaiting endpoints"}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#f8f7fb] p-4">
                    <p className="text-xs text-[#9992a5]">Check interval</p>
                    <p className="mt-1 font-semibold">Every {selectedMission.interval_minutes} minutes</p>
                  </div>
                </div>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                  <button onClick={() => setEditingMission(true)} className="flex-1 rounded-xl border border-[#e5e0ee] px-4 py-3 text-sm font-semibold hover:bg-[#faf9fc]">
                    Edit mission
                  </button>
                  <button onClick={() => toggleMission(selectedMission)} className={`flex-1 rounded-xl px-4 py-3 text-sm font-semibold ${selectedMission.enabled ? "bg-[#fff1e8] text-[#b96c37]" : "bg-[#eaf8f0] text-[#27875f]"}`}>
                    {selectedMission.enabled ? "Pause mission" : "Resume mission"}
                  </button>
                </div>
                <button
                  onClick={() => setShowDeleteConfirm(true)}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-[#f0d5da] px-4 py-3 text-sm font-semibold text-[#bd5368] transition hover:bg-[#fff6f7]"
                >
                  <X size={16} /> Delete mission
                </button>
              </>
            )}
            </div>
          </div>
        </div>
      )}

      {showDeleteConfirm && selectedMission && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#211b35]/55 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fff1f2] text-[#c65368]">
              <AlertCircle size={23} />
            </div>
            <h2 className="mt-5 text-xl font-bold">Delete this mission?</h2>
            <p className="mt-2 text-sm leading-6 text-[#817b90]">
              You are about to permanently delete <strong>{selectedMission.name}</strong>,
              including its endpoints, monitoring history and incident records.
              This action cannot be undone.
            </p>
            <div className="mt-7 flex gap-3">
              <button
                type="button"
                disabled={deletingMission}
                onClick={() => setShowDeleteConfirm(false)}
                className="flex-1 rounded-xl border border-[#e5e0ee] px-4 py-3 text-sm font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingMission}
                onClick={deleteMission}
                className="flex-1 rounded-xl bg-[#c65368] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
              >
                {deletingMission ? "Deleting..." : "Delete permanently"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRotation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#211b35]/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eaf8f0] text-[#299b70]"><ShieldCheck size={24} /></div>
            <h2 className="mt-5 text-2xl font-bold">Your new ELIO key is ready.</h2>
            <p className="mt-2 text-sm leading-6 text-[#898198]">Save this key now. Your old key and all existing sessions have been revoked.</p>
            <div className="mt-6 break-all rounded-xl border border-[#e5defc] bg-[#f8f5ff] p-4 font-mono text-sm font-bold tracking-wider text-[#493a82]">{newCode}</div>
            <button onClick={copyNewCode} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[#e5e0ee] px-4 py-3 text-sm font-semibold">{copied ? <CheckCircle2 size={17} /> : <Copy size={17} />}{copied ? "Copied" : "Copy ELIO key"}</button>
            <button onClick={finishRotation} className="mt-5 w-full rounded-xl bg-[#7256ed] px-5 py-4 font-semibold text-white">I've saved it. Sign in again</button>
            <button onClick={finishRotation} className="mt-3 w-full rounded-xl border border-[#e5e0ee] px-5 py-3 text-sm font-semibold text-[#817b90] hover:bg-[#faf9fc]">Cancel</button>
          </div>
        </div>
      )}
    </main>
  );
}
