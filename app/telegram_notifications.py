import hashlib
import os
import secrets
import sqlite3
from pathlib import Path
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Request, Header, HTTPException
from app.main import DB_PATH

router = APIRouter(prefix="/telegram", tags=["Telegram Notifications"])


def read_env_value(key, default=None):
    value = os.getenv(key)
    if value:
        return value

    env_file = Path(__file__).resolve().parent.parent / ".env"
    if env_file.exists():
        for line in env_file.read_text().splitlines():
            if line.startswith(key + "="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return default


BOT_TOKEN = read_env_value("TELEGRAM_BOT_TOKEN")
BOT_USERNAME = read_env_value("TELEGRAM_BOT_USERNAME", "meeteliobot")
WEBHOOK_SECRET = read_env_value("TELEGRAM_WEBHOOK_SECRET")

EVENT_PREFERENCES = {
    "incident_opened": "downtime",
    "incident_resolved": "recovery",
    "schema_changed": "schema_changes",
    "latency_spike": "latency",
    "incident_report": "incident_reports",
}


def db():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.row_factory = sqlite3.Row
    return conn


def hash_value(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def now():
    return datetime.now(timezone.utc)


def initialize_telegram_database():
    with db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS workspace_telegram (
                workspace_id INTEGER PRIMARY KEY,
                chat_id TEXT NOT NULL,
                connected_at TEXT NOT NULL,
                FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS telegram_link_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workspace_id INTEGER NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                expires_at TEXT NOT NULL,
                used INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS telegram_preferences (
                workspace_id INTEGER PRIMARY KEY,
                downtime INTEGER NOT NULL DEFAULT 1,
                recovery INTEGER NOT NULL DEFAULT 1,
                latency INTEGER NOT NULL DEFAULT 1,
                schema_changes INTEGER NOT NULL DEFAULT 1,
                incident_reports INTEGER NOT NULL DEFAULT 1,
                FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
            )
        """)


def authenticated_workspace(request: Request):
    token = request.headers.get("X-ELIO-Session", "").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Workspace session required")

    with db() as conn:
        workspace = conn.execute("""
            SELECT w.id, w.name
            FROM workspace_sessions s
            JOIN workspaces w ON w.id = s.workspace_id
            WHERE s.token_hash = ?
              AND s.active = 1
              AND w.active = 1
              AND s.expires_at > ?
        """, (hash_value(token), now().isoformat())).fetchone()

    if workspace is None:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    return workspace


class PreferencesUpdate(__import__("pydantic").BaseModel):
    downtime: bool = True
    recovery: bool = True
    latency: bool = True
    schema_changes: bool = True
    incident_reports: bool = True


async def send_telegram_message(chat_id: str, message: str):
    if not BOT_TOKEN:
        raise RuntimeError("Telegram bot token is not configured")

    async with httpx.AsyncClient(timeout=15.0, trust_env=False) as client:
        response = await client.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
            json={
                "chat_id": chat_id,
                "text": message,
                "disable_web_page_preview": True,
            },
        )
        response.raise_for_status()
        result = response.json()
        if not result.get("ok"):
            raise RuntimeError("Telegram rejected the message")


@router.post("/link")
def create_link(request: Request):
    workspace = authenticated_workspace(request)
    token = secrets.token_urlsafe(24)
    expires_at = now() + timedelta(minutes=10)

    with db() as conn:
        conn.execute("""
            UPDATE telegram_link_tokens
            SET used = 1
            WHERE workspace_id = ? AND used = 0
        """, (workspace["id"],))
        conn.execute("""
            INSERT INTO telegram_link_tokens
            (workspace_id, token_hash, expires_at)
            VALUES (?, ?, ?)
        """, (workspace["id"], hash_value(token), expires_at.isoformat()))

    return {
        "bot_username": BOT_USERNAME,
        "deep_link": f"https://t.me/{BOT_USERNAME}?start={token}",
        "expires_at": expires_at.isoformat(),
        "instructions": "Open Telegram and press Start to connect ELIO.",
    }


@router.get("/status")
def telegram_status(request: Request):
    workspace = authenticated_workspace(request)

    with db() as conn:
        connection = conn.execute("""
            SELECT connected_at FROM workspace_telegram
            WHERE workspace_id = ?
        """, (workspace["id"],)).fetchone()
        preferences = conn.execute("""
            SELECT downtime, recovery, latency, schema_changes, incident_reports
            FROM telegram_preferences WHERE workspace_id = ?
        """, (workspace["id"],)).fetchone()

    defaults = {
        "downtime": True,
        "recovery": True,
        "latency": True,
        "schema_changes": True,
        "incident_reports": True,
    }
    if preferences:
        defaults = {key: bool(preferences[key]) for key in defaults}

    return {
        "connected": connection is not None,
        "connected_at": connection["connected_at"] if connection else None,
        "preferences": defaults,
    }


@router.post("/preferences")
def update_preferences(payload: PreferencesUpdate, request: Request):
    workspace = authenticated_workspace(request)

    with db() as conn:
        conn.execute("""
            INSERT INTO telegram_preferences
            (workspace_id, downtime, recovery, latency, schema_changes, incident_reports)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(workspace_id) DO UPDATE SET
                downtime = excluded.downtime,
                recovery = excluded.recovery,
                latency = excluded.latency,
                schema_changes = excluded.schema_changes,
                incident_reports = excluded.incident_reports
        """, (
            workspace["id"],
            int(payload.downtime),
            int(payload.recovery),
            int(payload.latency),
            int(payload.schema_changes),
            int(payload.incident_reports),
        ))

    return {"status": "saved", "preferences": payload.model_dump()}


@router.post("/test")
async def test_notification(request: Request):
    workspace = authenticated_workspace(request)

    with db() as conn:
        connection = conn.execute("""
            SELECT chat_id FROM workspace_telegram WHERE workspace_id = ?
        """, (workspace["id"],)).fetchone()

    if connection is None:
        raise HTTPException(status_code=400, detail="Telegram is not connected")

    await send_telegram_message(
        connection["chat_id"],
        f"ELIO | TEST NOTIFICATION\n\n"
        f"Workspace: {workspace['name']}\n\n"
        "Your Telegram connection is working. "
        "ELIO will send your selected API alerts here.",
    )
    return {"status": "sent"}


@router.post("/disconnect")
def disconnect_telegram(request: Request):
    workspace = authenticated_workspace(request)

    with db() as conn:
        conn.execute(
            "DELETE FROM workspace_telegram WHERE workspace_id = ?",
            (workspace["id"],),
        )
        conn.execute(
            "UPDATE telegram_link_tokens SET used = 1 WHERE workspace_id = ?",
            (workspace["id"],),
        )

    return {"status": "disconnected"}


@router.post("/webhook")
async def telegram_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str | None = Header(default=None),
):
    if not WEBHOOK_SECRET or not secrets.compare_digest(
        x_telegram_bot_api_secret_token or "", WEBHOOK_SECRET
    ):
        raise HTTPException(status_code=403, detail="Invalid webhook secret")

    update = await request.json()
    message = update.get("message") or {}
    chat = message.get("chat") or {}
    text = message.get("text", "")

    if chat.get("type") != "private" or not text.startswith("/start "):
        return {"ok": True}

    token = text.split(maxsplit=1)[1].strip()
    if not token or len(token) > 64:
        return {"ok": True}

    with db() as conn:
        link = conn.execute("""
            SELECT workspace_id FROM telegram_link_tokens
            WHERE token_hash = ? AND used = 0 AND expires_at > ?
        """, (hash_value(token), now().isoformat())).fetchone()

        if link is None:
            return {"ok": True}

        workspace_id = link["workspace_id"]
        conn.execute("""
            INSERT INTO workspace_telegram
            (workspace_id, chat_id, connected_at)
            VALUES (?, ?, ?)
            ON CONFLICT(workspace_id) DO UPDATE SET
                chat_id = excluded.chat_id,
                connected_at = excluded.connected_at
        """, (workspace_id, str(chat["id"]), now().isoformat()))

        conn.execute("""
            UPDATE telegram_link_tokens SET used = 1 WHERE token_hash = ?
        """, (hash_value(token),))

    try:
        await send_telegram_message(
            str(chat["id"]),
            "ELIO is now connected to this Telegram chat.\n\n"
            "Your workspace notifications will arrive here.",
        )
    except Exception:
        pass

    return {"ok": True}


def format_duration(started_at, ended_at):
    try:
        start = datetime.fromisoformat(started_at)
        end = datetime.fromisoformat(ended_at)
        seconds = max(0, int((end - start).total_seconds()))
        minutes, remaining = divmod(seconds, 60)
        hours, minutes = divmod(minutes, 60)

        if hours:
            return f"{hours}h {minutes}m"
        if minutes:
            return f"{minutes}m {remaining}s"
        return f"{remaining}s"
    except (TypeError, ValueError):
        return "Unavailable"


def format_notification(row, context):
    event = row["event"]
    title = row["title"]
    message = row["message"]
    workspace = context["workspace_name"]
    endpoint_name = context["endpoint_name"] or f"Endpoint #{row['endpoint_id']}"
    method = context["method"] or "API"
    url = context["target_url"] or "Unavailable"
    status_code = context["status_code"]
    latency = context["latency_ms"]
    error = context["check_error"]
    incident_duration = context["incident_duration"]

    lines = [f"ELIO | {event.replace('_', ' ').upper()}"]
    lines.append(f"Workspace: {workspace}")
    lines.append("")
    lines.append(title)
    lines.append("")
    lines.append(f"Endpoint: {endpoint_name}")
    lines.append(f"Method: {method}")
    lines.append(f"URL: {url}")

    if event == "incident_opened":
        lines.append("")
        lines.append("WHAT HAPPENED")
        lines.append(message or "The endpoint failed its latest health check.")

        lines.append("")
        lines.append("DETECTED DETAILS")
        lines.append(f"HTTP status: {status_code if status_code is not None else 'No response'}")
        lines.append(f"Response time: {latency} ms" if latency is not None else "Response time: Unavailable")
        if error:
            lines.append(f"Error: {error}")

        lines.append("")
        lines.append("RECOMMENDED ACTION")
        if status_code is not None and status_code >= 500:
            lines.append("Inspect server logs, upstream dependencies and recent deployments.")
        elif status_code is not None and status_code >= 400:
            lines.append("Check request routing, authentication and endpoint configuration.")
        elif error:
            lines.append("Check server availability, network connectivity and upstream services.")
        else:
            lines.append("Inspect the endpoint's latest health check and server logs.")

    elif event == "incident_resolved":
        lines.append("")
        lines.append("RECOVERY")
        lines.append(message or "The endpoint has returned to a healthy state.")
        lines.append(f"Current HTTP status: {status_code if status_code is not None else 'Unavailable'}")
        if latency is not None:
            lines.append(f"Current response time: {latency} ms")
        lines.append(f"Incident duration: {incident_duration}")

    else:
        lines.append("")
        lines.append(message or "ELIO detected an event requiring attention.")

    lines.append("")
    lines.append(f"Incident #{row['incident_id']} | Endpoint #{row['endpoint_id']}")
    return "\n".join(lines)


async def deliver_workspace_notification(row):
    event = row["event"]
    preference = EVENT_PREFERENCES.get(event)
    if preference is None:
        return False

    with db() as conn:
        context = conn.execute("""
            SELECT
                w.name AS workspace_name,
                e.name AS endpoint_name,
                e.method,
                e.target_url,
                c.status_code,
                c.latency_ms,
                c.error AS check_error,
                i.created_at AS incident_created_at,
                i.resolved_at AS incident_resolved_at,
                CASE
                    WHEN i.created_at IS NOT NULL AND i.resolved_at IS NOT NULL
                    THEN CAST((julianday(i.resolved_at) - julianday(i.created_at)) * 86400 AS INTEGER)
                    ELSE NULL
                END AS duration_seconds
            FROM missions m
            JOIN workspaces w ON w.id = m.workspace_id
            LEFT JOIN workspace_telegram t ON t.workspace_id = w.id
            LEFT JOIN telegram_preferences p ON p.workspace_id = w.id
            LEFT JOIN api_endpoints e ON e.id = ?
            LEFT JOIN endpoint_incidents i ON i.id = ?
            LEFT JOIN endpoint_checks c ON c.id = i.check_id
            WHERE m.id = ?
        """, (
            row["endpoint_id"],
            row["incident_id"] if row["incident_id"] else None,
            row["mission_id"],
        )).fetchone()

        if context is None or not context["workspace_name"]:
            return False

        connection = conn.execute("""
            SELECT t.chat_id, p.downtime, p.recovery, p.latency,
                   p.schema_changes, p.incident_reports
            FROM workspace_telegram t
            JOIN missions m ON m.workspace_id = t.workspace_id
            LEFT JOIN telegram_preferences p ON p.workspace_id = t.workspace_id
            WHERE m.id = ?
        """, (row["mission_id"],)).fetchone()

    if connection is None:
        return False

    enabled = connection[preference]
    if enabled is None:
        enabled = 1
    if not enabled:
        return False

    context = dict(context)
    seconds = context.pop("duration_seconds", None)
    context["incident_duration"] = (
        f"{seconds // 3600}h {(seconds % 3600) // 60}m"
        if seconds is not None and seconds >= 3600
        else f"{seconds // 60}m {seconds % 60}s"
        if seconds is not None
        else "Unavailable"
    )

    message = format_notification(row, context)
    await send_telegram_message(connection["chat_id"], message)
    return True


initialize_telegram_database()
