
"use client";

import ElioLogo from "./components/ElioLogo";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity, ArrowRight, Check, ChevronRight, CircleAlert,
  Clock3, Code2, Menu, MessageCircle, SearchCheck,
  Send, ShieldCheck, X, Zap
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_ELIO_API_URL;

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="lp-label">
      <span />
      {children}
    </div>
  );
}

export default function Home() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    // Always start the landing page at the top on a fresh load.
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }
    window.scrollTo(0, 0);

    let active = true;

    async function checkSession() {
      const token = localStorage.getItem("elio_session");
      if (!token || !API) return;

      try {
        const response = await fetch(`${API}/workspaces/me`, {
          headers: { "X-ELIO-Session": token },
          cache: "no-store",
        });

        if (!active) return;

        if (response.ok) setHasSession(true);
        else if (response.status === 401) {
          localStorage.removeItem("elio_session");
          localStorage.removeItem("elio_workspace");
        }
      } catch (error) {
        console.error("ELIO session check failed:", error);
      }
    }

    checkSession();
    return () => { active = false; };
  }, []);



  const destination = hasSession ? "/dashboard" : "/start";
  const cta = hasSession ? "Open workspace" : "Create your ELIO workspace";

  const navigateToSection = (id: string) => {
    setMenuOpen(false);

    const target = document.getElementById(id);
    if (!target) return;

    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search
    );

    target.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  return (
    <main className="landing-page">
      <header className="lp-header">
        <Link href="/" className="lp-brand" aria-label="ELIO home">
          <ElioLogo size={39} />
          <span>elio</span>
        </Link>

        <nav id="elio-mobile-navigation" className={`lp-nav ${menuOpen ? "lp-nav-open" : ""}`}>
          <a href="#capabilities" onClick={(e) => { e.preventDefault(); navigateToSection("capabilities"); }}>Capabilities</a>
          <a href="#incident-flow" onClick={(e) => { e.preventDefault(); navigateToSection("incident-flow"); }}>How it works</a>
          <a href="#security" onClick={(e) => { e.preventDefault(); navigateToSection("security"); }}>Security</a>
          <Link href="/start" className="lp-nav-cta" onClick={() => setMenuOpen(false)}>
            {hasSession ? "Open workspace" : "Meet ELIO"} <ArrowRight size={15} />
          </Link>
        </nav>

        <button
          className={`lp-menu-button ${menuOpen ? "is-open" : ""}`}
          type="button"
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          aria-expanded={menuOpen}
          aria-controls="elio-mobile-navigation"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          {menuOpen ? <X size={22} strokeWidth={2.2} /> : <Menu size={22} strokeWidth={2.2} />}
        </button>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-copy">
          <SectionLabel>YOUR PERSONAL AI AGENT FOR API RELIABILITY</SectionLabel>

          <h1>
            Your APIs have<br />
            a new best<br />
            <span>friend.</span>
          </h1>

          <p className="lp-lead">
            Meet ELIO, your personal AI agent for API monitoring and incident
            response. It keeps watch over your endpoints, investigates unusual
            behaviour and sends you the updates that matter.
          </p>

          <div className="lp-actions">
            <Link href={destination} className="lp-button">
              {cta} <ArrowRight size={18} />
            </Link>
          </div>

          <div className="lp-trust-line">
            <ShieldCheck size={17} />
            <span>Private workspace. Your endpoints. Your data.</span>
          </div>
        </div>

        <div className="lp-hero-visual">
          <div className="lp-preview">
            <div className="lp-preview-header">
              <div className="lp-preview-brand">
                <ElioLogo size={32} />
                <strong>elio</strong>
              </div>
              <span className="lp-active"><i /> ON WATCH</span>
            </div>

            <div className="lp-preview-intro">
              <span>YOUR AGENT'S WORKSPACE</span>
              <h2>API status</h2>
              <p>ELIO is keeping an eye on your endpoints.</p>
            </div>

            <div className="lp-stats">
              <div><span>ENDPOINTS</span><strong>03</strong></div>
              <div><span>RESPONDING</span><strong className="lp-green">02</strong></div>
              <div><span>ATTENTION</span><strong className="lp-orange">01</strong></div>
            </div>

            <div className="lp-endpoints-heading">
              <strong>Endpoints on watch</strong>
              <span>STATUS</span>
            </div>

            <div className="lp-endpoint">
              <span className="lp-endpoint-icon"><Activity size={18} /></span>
              <div><strong>Production API</strong><small>api.example.com</small></div>
              <span className="lp-health"><i /> Healthy</span>
            </div>

            <div className="lp-endpoint">
              <span className="lp-endpoint-icon"><Code2 size={18} /></span>
              <div><strong>Payments API</strong><small>payments.example.com</small></div>
              <span className="lp-health"><i /> Healthy</span>
            </div>

            <div className="lp-endpoint lp-endpoint-warning">
              <span className="lp-endpoint-icon"><CircleAlert size={18} /></span>
              <div><strong>Data API</strong><small>data.example.com</small></div>
              <span className="lp-attention">Attention</span>
            </div>

            <div className="lp-agent-update">
              <span className="lp-agent-icon"><ElioLogo size={31} /></span>
              <div>
                <strong>ELIO noticed something.</strong>
                <p>Response time has increased. Available monitoring data is being reviewed.</p>
              </div>
            </div>

            <div className="lp-preview-footer">
              <span><Activity size={14} /> ON WATCH</span>
              <span><Clock3 size={14} /> EVENT HISTORY</span>
            </div>
          </div>
          <div className="lp-preview-caption">
            <span className="lp-caption-dot" />
            Illustrative workspace preview
          </div>
        </div>
      </section>

      <section className="lp-capabilities" id="capabilities">
        <div className="lp-section-heading">
          <SectionLabel>YOUR AGENT AT WORK</SectionLabel>
          <h2>Always watching. <span>Never out of the loop.</span></h2>
          <p>ELIO handles the routine checks and brings important changes to your attention.</p>
        </div>

        <div className="lp-capability-grid">
          <article className="lp-capability">
            <span className="lp-card-icon"><Activity size={22} /></span>
            <span className="lp-card-number">01</span>
            <h3>Keeps watch</h3>
            <p>Checks API availability, HTTP responses and response times on a recurring schedule.</p>
          </article>

          <article className="lp-capability">
            <span className="lp-card-icon"><Zap size={22} /></span>
            <span className="lp-card-number">02</span>
            <h3>Spots changes</h3>
            <p>Identifies failed checks, unusual latency and changes in response structure.</p>
          </article>

          <article className="lp-capability">
            <span className="lp-card-icon"><SearchCheck size={22} /></span>
            <span className="lp-card-number">03</span>
            <h3>Looks into incidents</h3>
            <p>Reviews available monitoring evidence and surfaces useful findings about incidents.</p>
          </article>

          <article className="lp-capability">
            <span className="lp-card-icon"><Send size={22} /></span>
            <span className="lp-card-number">04</span>
            <h3>Keeps you informed</h3>
            <p>Sends incident, recovery, latency and schema-change updates through Telegram.</p>
          </article>
        </div>
      </section>

      <section className="lp-incident" id="incident-flow">
        <div className="lp-section-heading lp-incident-heading">
          <SectionLabel>WHEN SOMETHING CHANGES</SectionLabel>
          <h2>ELIO is on it. <span>You're in the loop.</span></h2>
          <p>From the first failed check to the recovery update, here's what happens.</p>
        </div>

        <div className="lp-timeline">
          <article>
            <span className="lp-step-number">01</span>
            <span className="lp-timeline-icon lp-icon-alert"><Activity size={21} /></span>
            <div>
              <span className="lp-step-label">DETECTION</span>
              <h3>An endpoint fails a check.</h3>
              <p>ELIO detects repeated unsuccessful responses from a configured endpoint.</p>
            </div>
            <span className="lp-step-tag lp-tag-alert">Incident detected</span>
          </article>

          <article>
            <span className="lp-step-number">02</span>
            <span className="lp-timeline-icon"><SearchCheck size={21} /></span>
            <div>
              <span className="lp-step-label">INVESTIGATION</span>
              <h3>ELIO reviews the evidence.</h3>
              <p>It examines available response data and signals to identify likely causes.</p>
            </div>
            <span className="lp-step-tag">Evidence reviewed</span>
          </article>

          <article>
            <span className="lp-step-number">03</span>
            <span className="lp-timeline-icon"><MessageCircle size={21} /></span>
            <div>
              <span className="lp-step-label">NOTIFICATION</span>
              <h3>You get the important details.</h3>
              <p>Incident details and relevant findings are sent to your connected Telegram account.</p>
            </div>
            <span className="lp-step-tag">Telegram alert</span>
          </article>

          <article>
            <span className="lp-step-number">04</span>
            <span className="lp-timeline-icon lp-icon-success"><Check size={21} /></span>
            <div>
              <span className="lp-step-label">RECOVERY</span>
              <h3>Your endpoint responds again.</h3>
              <p>ELIO detects recovery and records the event in your workspace history.</p>
            </div>
            <span className="lp-step-tag lp-tag-success">Recovery recorded</span>
          </article>
        </div>
        <p className="lp-evidence-note">
          <ShieldCheck size={17} />
          ELIO reports monitoring evidence and likely causes, not unsupported guesses.
        </p>
      </section>

      <section className="lp-how">
        <div className="lp-section-heading">
          <SectionLabel>GETTING STARTED</SectionLabel>
          <h2>Three steps. <span>ELIO takes watch.</span></h2>
          <p>Set up your workspace and let your agent handle the routine monitoring.</p>
        </div>

        <div className="lp-how-grid">
          <article>
            <span>01</span>
            <h3>Give ELIO a workspace</h3>
            <p>Create your private workspace and save your ELIO Key securely.</p>
          </article>
          <article>
            <span>02</span>
            <h3>Choose what to watch</h3>
            <p>Add the API endpoints you want ELIO to monitor.</p>
          </article>
          <article>
            <span>03</span>
            <h3>Connect with ELIO</h3>
            <p>Link Telegram so your agent can send you monitoring updates.</p>
          </article>
        </div>
      </section>

      <section className="lp-security" id="security">
        <div className="lp-security-symbol"><ShieldCheck size={28} /></div>
        <div className="lp-security-copy">
          <SectionLabel>YOUR WORKSPACE, YOUR CONTROL</SectionLabel>
          <h2>Private by <span>design.</span></h2>
          <p>
            Your workspace is protected by your ELIO Key. Keep it secure:
            it cannot be retrieved later. ELIO runs in an isolated environment
            and uses controlled connections to the services it needs.
            Only configure endpoints you trust.
          </p>
        </div>
      </section>

      <section className="lp-final">
        <SectionLabel>YOUR AGENT IS READY WHEN YOU ARE</SectionLabel>
        <h2>
          Your APIs have<br />
          <span>a new best friend.</span>
        </h2>
        <p>One workspace for monitoring, incident updates and API visibility.</p>
        <Link href={destination} className="lp-button">
          {cta} <ArrowRight size={18} />
        </Link>
      </section>

      <footer className="lp-footer">
        <Link href="/" className="lp-brand">
          <ElioLogo size={35} />
          <span>elio</span>
        </Link>
        <span className="lp-footer-tagline">Your personal AI agent for API reliability.</span>
        <div className="lp-footer-meta">
          <a href="https://fly.io" target="_blank" rel="noopener noreferrer">
            Powered by <strong>Fly.io</strong> <ArrowRight size={12} />
          </a>
          <span>© 2026 ELIO</span>
        </div>
      </footer>
    </main>
  );
}
