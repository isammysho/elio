/* eslint-disable react/no-unescaped-entities */
"use client";

import ElioLogo from "../components/ElioLogo";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
  LockKeyhole,
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_ELIO_API_URL;

type Mode = "welcome" | "register" | "login" | "created" | "recover" | "recovered";

export default function StartPage() {
  const router = useRouter();

  const [mode, setMode] = useState<Mode>("welcome");
  const [name, setName] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [generatedCode, setGeneratedCode] = useState("");
  const [recoveryPhrase, setRecoveryPhrase] = useState("");
  const [recoveryInput, setRecoveryInput] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [recoveryCopied, setRecoveryCopied] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    let active = true;

    async function checkSession() {
      const token = localStorage.getItem("elio_session");

      if (!token || !API) {
        if (active) setCheckingSession(false);
        return;
      }

      try {
        const response = await fetch(`${API}/workspaces/me`, {
          headers: { "X-ELIO-Session": token },
          cache: "no-store",
        });

        if (!active) return;

        if (response.ok) {
          router.replace("/dashboard");
          return;
        }

        if (response.status === 401) {
          localStorage.removeItem("elio_session");
          localStorage.removeItem("elio_workspace");
        }
      } catch (error) {
        console.error("ELIO session check failed:", error);
      } finally {
        if (active) setCheckingSession(false);
      }
    }

    checkSession();
    return () => { active = false; };
  }, [router]);


  async function register() {
    if (!API) {
      setError("ELIO API configuration is missing.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API}/workspaces/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Account creation failed.");
      }

      setGeneratedCode(data.access_code);
      setRecoveryPhrase(data.recovery_phrase);
      setSaved(false);
      setShowCode(false);
      setMode("created");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  async function copyRecoveryPhrase() {
    try {
      await navigator.clipboard.writeText(recoveryPhrase);
      setRecoveryCopied(true);
      setTimeout(() => setRecoveryCopied(false), 2000);
    } catch {
      setError("Copy failed. Select and copy the recovery phrase manually.");
    }
  }

  async function recover() {
    if (!API) {
      setError("ELIO API configuration is missing.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API}/workspaces/recover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_phrase: recoveryInput.trim() }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || "Recovery failed.");
      }

      setGeneratedCode(data.new_access_code);
      setRecoveryPhrase(data.new_recovery_phrase);
      setRecoveryCopied(false);
      setShowCode(true);
      setSaved(false);
      setMode("recovered");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recovery failed.");
    } finally {
      setLoading(false);
    }
  }

  async function login(code: string) {
    if (!API) {
      setError("ELIO API configuration is missing.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API}/workspaces/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access_code: code.trim().toUpperCase() }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Invalid access code.");
      }

      localStorage.setItem("elio_session", data.session_token);
      localStorage.setItem("elio_workspace", JSON.stringify({
        id: data.workspace_id,
        name: data.workspace_name,
      }));

      setAccessCode("");
      window.location.replace("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setLoading(false);
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Copy failed. Select and copy the code manually.");
    }
  }

  async function continueToWorkspace() {
    if (!saved) {
      setError("Please confirm that you have saved your ELIO Key and recovery phrase.");
      return;
    }

    await login(generatedCode);
  }

  if (checkingSession) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#faf8ff] text-[#211b35]">
        <div className="text-center">
          <ElioLogo size={48} />
          <p className="mt-4 text-sm font-medium text-[#817894]">
            Checking your workspace...
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#faf8ff] text-[#211b35]">
      <div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-6 py-6 sm:px-10">
        <header className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="start-brand"
            aria-label="ELIO home"
          >
            <ElioLogo size={37} />
            <span>elio</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setError("");
              setMode(mode === "login" ? "welcome" : "login");
            }}
            className="text-sm font-semibold text-[#65558e] hover:text-[#7256ed]"
          >
            {mode === "login" ? "Create a workspace" : "Already have a workspace?"}
          </button>
        </header>

        <section className="grid flex-1 items-center gap-12 py-12 lg:grid-cols-[1fr_0.85fr] lg:gap-24">
          <div className="hidden lg:block">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#e5defc] bg-white px-4 py-2 text-sm font-medium text-[#765ed2]">
              <ShieldCheck size={15} />
              Your APIs have a new best friend.
            </div>

            <h1 className="max-w-xl text-6xl font-bold leading-[1.08] tracking-[-0.055em]">
              Your API world,
              <br />
              <span className="text-[#8065ed]">under control.</span>
            </h1>

            <p className="mt-7 max-w-lg text-lg leading-8 text-[#777087]">
              One personal agent to watch your APIs, spot unusual behaviour,
              investigate incidents and keep you informed.
            </p>

            <div className="mt-12 grid max-w-lg grid-cols-2 gap-4">
              <div className="rounded-2xl border border-[#eae5f5] bg-white p-5">
                <ShieldCheck className="mb-3 text-[#8065ed]" size={23} />
                <p className="font-semibold">Private by design</p>
                <p className="mt-1 text-sm text-[#888198]">
                  Your workspace belongs to you.
                </p>
              </div>
              <div className="rounded-2xl border border-[#eae5f5] bg-white p-5">
                <LockKeyhole className="mb-3 text-[#ed8eaa]" size={23} />
                <p className="font-semibold">One ELIO Key</p>
                <p className="mt-1 text-sm text-[#888198]">
                  Your ELIO Key is all you need to sign in.
                </p>
              </div>
            </div>
          </div>

          <div className="mx-auto w-full max-w-md">
            <div className="rounded-[28px] border border-[#ebe6f5] bg-white p-7 shadow-[0_24px_80px_rgba(62,42,112,0.08)] sm:p-9">
              {mode !== "welcome" && mode !== "created" && (
                <button
                  onClick={() => {
                    setError("");
                    setMode("welcome");
                  }}
                  className="mb-7 flex items-center gap-2 text-sm text-[#898198] hover:text-[#7256ed]"
                >
                  <ArrowLeft size={16} />
                  Back
                </button>
              )}

              {mode === "welcome" && (
                <>
                  <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f0ebff] text-[#8065ed]">
                    <KeyRound size={23} />
                  </div>
                  <p className="text-sm font-semibold text-[#8065ed]">
                    GET STARTED WITH ELIO
                  </p>
                  <h2 className="mt-3 text-3xl font-bold tracking-tight">
                    Your own little command centre.
                  </h2>
                  <p className="mt-3 text-sm leading-6 text-[#898198]">
                    Create your personal workspace or access the one you
                    already have.
                  </p>

                  <div className="mt-8 space-y-3">
                    <button
                      onClick={() => setMode("register")}
                      className="flex w-full items-center justify-between rounded-xl bg-[#7256ed] px-5 py-4 font-semibold text-white transition hover:bg-[#6144d9]"
                    >
                      Create your ELIO workspace
                      <ArrowRight size={19} />
                    </button>
                    <button
                      onClick={() => setMode("login")}
                      className="flex w-full items-center justify-between rounded-xl border border-[#e9e4f2] px-5 py-4 font-semibold transition hover:bg-[#faf8ff]"
                    >
                      I have an ELIO Key
                      <KeyRound size={19} />
                    </button>
                    <button
                      onClick={() => { setError(""); setMode("recover"); }}
                      className="w-full pt-2 text-sm font-semibold text-[#8065ed] hover:text-[#6144d9]"
                    >
                      Lost your ELIO Key?
                    </button>
                  </div>
                </>
              )}

              {mode === "register" && (
                <>
                  <p className="text-sm font-semibold text-[#8065ed]">
                    STEP 01 / REGISTRATION
                  </p>
                  <h2 className="mt-3 text-3xl font-bold tracking-tight">
                    Create your ELIO workspace.
                  </h2>
                  <p className="mt-3 text-sm leading-6 text-[#898198]">
                    Give your personal ELIO workspace a name. ELIO will generate your private ELIO Key. This is the only credential you need to access your workspace.
                  </p>

                  <form
                    className="mt-8 space-y-5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      register();
                    }}
                  >
                    <label className="block">
                      <span className="mb-2 block text-sm font-semibold">
                        Workspace name
                      </span>
                      <input
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder="e.g. My workspace"
                        minLength={2}
                        maxLength={60}
                        required
                        className="w-full rounded-xl border border-[#e5e0ee] bg-[#fdfcff] px-4 py-4 outline-none transition focus:border-[#927cf0] focus:ring-4 focus:ring-[#8065ed]/10"
                      />
                    </label>

                    <button
                      disabled={loading || name.trim().length < 2}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#7256ed] px-5 py-4 font-semibold text-white transition hover:bg-[#6144d9] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {loading ? "Creating workspace..." : "Create your ELIO workspace"}
                      {!loading && <ArrowRight size={18} />}
                    </button>
                  </form>
                </>
              )}

              {mode === "login" && (
                <>
                  <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f0ebff] text-[#8065ed]">
                    <KeyRound size={23} />
                  </div>
                  <p className="text-sm font-semibold text-[#8065ed]">
                    WELCOME BACK
                  </p>
                  <h2 className="mt-3 text-3xl font-bold tracking-tight">
                    Welcome back to ELIO.
                  </h2>
                  <p className="mt-3 text-sm leading-6 text-[#898198]">
                    Enter your ELIO Key to access your private workspace.
                  </p>

                  <form
                    className="mt-8 space-y-5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      login(accessCode);
                    }}
                  >
                    <label className="block">
                      <span className="mb-2 block text-sm font-semibold">
                        Access code
                      </span>
                      <input
                        value={accessCode}
                        onChange={(event) => setAccessCode(event.target.value)}
                        placeholder="Enter your ELIO Key"
                        name="elio-access-code"
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        required
                        className="w-full rounded-xl border border-[#e5e0ee] bg-[#fdfcff] px-4 py-4 font-mono text-sm tracking-wider outline-none transition focus:border-[#927cf0] focus:ring-4 focus:ring-[#8065ed]/10"
                      />
                    </label>

                    <button
                      disabled={loading || !accessCode.trim()}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#7256ed] px-5 py-4 font-semibold text-white transition hover:bg-[#6144d9] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {loading ? "Signing in..." : "Open my workspace"}
                      {!loading && <ArrowRight size={18} />}
                    </button>
                  </form>
                  <button
                    onClick={() => { setError(""); setMode("recover"); }}
                    className="mt-5 w-full text-center text-sm font-semibold text-[#8065ed] hover:text-[#6144d9]"
                  >
                    Lost your ELIO Key?
                  </button>
                </>
              )}

              {(mode === "created" || mode === "recovered") && (
                <>
                  <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e9f9f0] text-[#279b65]">
                    <Check size={24} />
                  </div>
                  <p className="text-sm font-semibold text-[#279b65]">
                    {mode === "created" ? "WORKSPACE CREATED" : "KEY RECOVERED"}
                  </p>
                  <h2 className="mt-3 text-3xl font-bold tracking-tight">
                    {mode === "created" ? "Your ELIO credentials. Keep them safe." : "Your new ELIO Key."}
                  </h2>
                  <p className="mt-3 text-sm leading-6 text-[#898198]">
                    {mode === "created"
                      ? "Your ELIO Key signs you in. Your recovery phrase lets you replace a lost key. Both are shown only once. Save them somewhere secure."
                      : "Your old ELIO Key and all previous sessions have been invalidated. Your recovery phrase has also been replaced. Save both new credentials before continuing."}
                  </p>

                  <div className="relative mt-7 rounded-2xl border border-[#e5defc] bg-[#f8f5ff] p-5">
                    <p className="mb-3 text-xs font-bold tracking-widest text-[#8b7bb7]">
                      YOUR ELIO KEY
                    </p>
                    <div className="break-all font-mono text-lg font-bold tracking-[0.12em] text-[#493a82]">
                      {showCode ? generatedCode : "•••• •••• •••• •••• ••••"}
                    </div>
                    <div className="mt-5 flex gap-2">
                      <button
                        onClick={() => setShowCode(!showCode)}
                        className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#e3dcf3] bg-white px-3 py-3 text-sm font-semibold"
                      >
                        {showCode ? <EyeOff size={16} /> : <Eye size={16} />}
                        {showCode ? "Hide" : "Reveal"}
                      </button>
                      <button
                        onClick={copyCode}
                        className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#e3dcf3] bg-white px-3 py-3 text-sm font-semibold"
                      >
                        {copied ? <Check size={16} /> : <Copy size={16} />}
                        {copied ? "Copied" : "Copy ELIO Key"}
                      </button>
                    </div>
                  </div>

                  {(mode === "created" || mode === "recovered") && (
                    <div className="mt-5 rounded-2xl border border-[#d9eee5] bg-[#f4fbf7] p-5">
                      <p className="mb-2 text-xs font-bold tracking-widest text-[#398568]">
                        YOUR RECOVERY PHRASE
                      </p>
                      <p className="break-all font-mono text-sm font-bold leading-7 text-[#285e4b]">
                        {recoveryPhrase}
                      </p>
                      <button
                        onClick={copyRecoveryPhrase}
                        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-[#d5e9df] bg-white px-3 py-3 text-sm font-semibold text-[#285e4b]"
                      >
                        {recoveryCopied ? <Check size={16} /> : <Copy size={16} />}
                        {recoveryCopied ? "Copied" : "Copy recovery phrase"}
                      </button>
                    </div>
                  )}

                  <label className="mt-6 flex cursor-pointer items-start gap-3 text-sm leading-6 text-[#625b72]">
                    <input
                      type="checkbox"
                      checked={saved}
                      onChange={(event) => setSaved(event.target.checked)}
                      className="mt-1 h-4 w-4 accent-[#7256ed]"
                    />
                    "I have saved both my ELIO Key and recovery phrase somewhere secure."
                  </label>

                  <button
                    onClick={continueToWorkspace}
                    disabled={loading || !saved}
                    className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#7256ed] px-5 py-4 font-semibold text-white transition hover:bg-[#6144d9] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {loading ? "Opening workspace..." : "Continue to ELIO"}
                    {!loading && <ArrowRight size={18} />}
                  </button>
                </>
              )}

              {mode === "recover" && (
                <>
                  <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f0ebff] text-[#8065ed]">
                    <KeyRound size={23} />
                  </div>
                  <p className="text-sm font-semibold text-[#8065ed]">
                    WORKSPACE RECOVERY
                  </p>
                  <h2 className="mt-3 text-3xl font-bold tracking-tight">
                    Recover your ELIO Key.
                  </h2>
                  <p className="mt-3 text-sm leading-6 text-[#898198]">
                    Enter the recovery phrase you saved when creating your workspace. ELIO will issue a new key and revoke existing sessions.
                  </p>
                  <form
                    className="mt-8 space-y-5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      recover();
                    }}
                  >
                    <label className="block">
                      <span className="mb-2 block text-sm font-semibold">
                        Recovery phrase
                      </span>
                      <textarea
                        value={recoveryInput}
                        onChange={(event) => setRecoveryInput(event.target.value)}
                        placeholder="Enter your recovery phrase"
                        rows={3}
                        autoComplete="off"
                        spellCheck={false}
                        required
                        className="w-full resize-none rounded-xl border border-[#e5e0ee] bg-[#fdfcff] px-4 py-4 font-mono text-sm leading-6 outline-none transition focus:border-[#927cf0] focus:ring-4 focus:ring-[#8065ed]/10"
                      />
                    </label>
                    <button
                      disabled={loading || !recoveryInput.trim()}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#7256ed] px-5 py-4 font-semibold text-white transition hover:bg-[#6144d9] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {loading ? "Recovering workspace..." : "Recover my ELIO Key"}
                      {!loading && <ArrowRight size={18} />}
                    </button>
                  </form>
                </>
              )}

              {error && (
                <div
                  role="alert"
                  className="mt-5 rounded-xl border border-[#f5d2d8] bg-[#fff5f6] px-4 py-3 text-sm text-[#b33f56]"
                >
                  {error}
                </div>
              )}

              <div className="mt-8 border-t border-[#f0edf5] pt-5 text-center">
                <p className="text-xs leading-5 text-[#a09aaa]">
                  <ShieldCheck className="mr-1 inline-block" size={14} />
                  No email. No password. Your workspace, protected by your ELIO Key.
                </p>
              </div>
            </div>

            <p className="mt-6 text-center text-xs text-[#aaa4b5]">
              ELIO · Your personal API reliability agent
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
