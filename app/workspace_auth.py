import base64
import hashlib
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.main import DB_PATH

router = APIRouter(prefix="/workspaces", tags=["Workspaces"])


def db():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.row_factory = sqlite3.Row
    return conn


def hash_secret(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def generate_access_code() -> str:
    return base64.b32encode(
        secrets.token_bytes(20)
    ).decode().rstrip("=")


def generate_recovery_phrase() -> str:
    raw = base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")
    return "-".join(raw[i:i + 4] for i in range(0, len(raw), 4))


def normalize_recovery_phrase(value: str) -> str:
    return "".join(value.upper().split()).replace("-", "")


def initialize_workspace_database():
    with db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS workspaces (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                access_code_hash TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1
            )
        """)

        workspace_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(workspaces)")
        }
        if "recovery_phrase_hash" not in workspace_columns:
            conn.execute(
                "ALTER TABLE workspaces ADD COLUMN recovery_phrase_hash TEXT"
            )

        conn.execute("""
            CREATE TABLE IF NOT EXISTS workspace_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workspace_id INTEGER NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1,
                FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS auth_rate_limits (
                bucket TEXT PRIMARY KEY,
                window_started INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0
            )
        """)

        columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(missions)")
        }

        if "workspace_id" not in columns:
            conn.execute(
                "ALTER TABLE missions ADD COLUMN workspace_id INTEGER"
            )


def enforce_rate_limit(
    request: Request,
    action: str,
    limit: int,
    window_seconds: int,
):
    client_ip = request.client.host if request.client else "unknown"
    bucket = hash_secret(f"{action}:{client_ip}")
    now = int(datetime.now(timezone.utc).timestamp())

    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")

        row = conn.execute(
            "SELECT window_started, attempts FROM auth_rate_limits WHERE bucket = ?",
            (bucket,),
        ).fetchone()

        if row is None or now - row["window_started"] >= window_seconds:
            conn.execute(
                """
                INSERT INTO auth_rate_limits (bucket, window_started, attempts)
                VALUES (?, ?, 1)
                ON CONFLICT(bucket) DO UPDATE SET
                    window_started = excluded.window_started,
                    attempts = 1
                """,
                (bucket, now),
            )
            return

        if row["attempts"] >= limit:
            retry_after = max(1, window_seconds - (now - row["window_started"]))
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Please try again later.",
                headers={"Retry-After": str(retry_after)},
            )

        conn.execute(
            "UPDATE auth_rate_limits SET attempts = attempts + 1 WHERE bucket = ?",
            (bucket,),
        )


class WorkspaceCreate(BaseModel):
    name: str = Field(min_length=2, max_length=60)


class WorkspaceAccess(BaseModel):
    access_code: str = Field(min_length=20, max_length=40)


class WorkspaceRename(BaseModel):
    name: str = Field(min_length=2, max_length=60)


class WorkspaceRecovery(BaseModel):
    recovery_phrase: str = Field(min_length=32, max_length=64)


@router.post("/register", status_code=201)
def register_workspace(payload: WorkspaceCreate, request: Request):
    enforce_rate_limit(request, "register", 5, 3600)
    workspace_name = payload.name.strip()
    if len(workspace_name) < 2:
        raise HTTPException(
            status_code=400,
            detail="Workspace name must contain at least 2 characters",
        )

    access_code = generate_access_code()
    recovery_phrase = generate_recovery_phrase()
    created_at = datetime.now(timezone.utc).isoformat()

    with db() as conn:
        cursor = conn.execute(
            """
            INSERT INTO workspaces
            (name, access_code_hash, recovery_phrase_hash, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (
                workspace_name,
                hash_secret(access_code),
                hash_secret(normalize_recovery_phrase(recovery_phrase)),
                created_at,
            ),
        )

        workspace_id = cursor.lastrowid

    return {
        "workspace_id": workspace_id,
        "workspace_name": workspace_name,
        "access_code": access_code,
        "recovery_phrase": recovery_phrase,
        "warning": "Save your ELIO Key and recovery phrase securely. Neither can be retrieved later.",
    }


@router.post("/recover")
def recover_workspace(payload: WorkspaceRecovery, request: Request):
    enforce_rate_limit(request, "recover", 5, 3600)

    phrase = normalize_recovery_phrase(payload.recovery_phrase)
    if len(phrase) != 32:
        return JSONResponse(
            status_code=400,
            content={"detail": "Invalid recovery phrase."},
        )

    phrase_hash = hash_secret(phrase)
    new_code = generate_access_code()
    new_recovery_phrase = generate_recovery_phrase()

    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        workspace = conn.execute(
            """
            SELECT id, name
            FROM workspaces
            WHERE recovery_phrase_hash = ? AND active = 1
            """,
            (phrase_hash,),
        ).fetchone()

        if workspace is None:
            return JSONResponse(
                status_code=400,
                content={"detail": "Invalid recovery phrase."},
            )

        conn.execute(
            """
            UPDATE workspaces
            SET access_code_hash = ?,
                recovery_phrase_hash = ?
            WHERE id = ?
            """,
            (
                hash_secret(new_code),
                hash_secret(normalize_recovery_phrase(new_recovery_phrase)),
                workspace["id"],
            ),
        )
        conn.execute(
            "UPDATE workspace_sessions SET active = 0 WHERE workspace_id = ?",
            (workspace["id"],),
        )

    return {
        "workspace_id": workspace["id"],
        "workspace_name": workspace["name"],
        "new_access_code": new_code,
        "new_recovery_phrase": new_recovery_phrase,
        "message": "Your ELIO Key and recovery phrase have been replaced. All previous sessions have been revoked.",
    }


@router.post("/recovery/rotate")
def rotate_recovery_phrase(request: Request):
    workspace = getattr(request.state, "workspace", None)
    if workspace is None:
        return JSONResponse(
            status_code=401,
            content={"detail": "Workspace session required"},
        )

    phrase = generate_recovery_phrase()
    with db() as conn:
        conn.execute(
            "UPDATE workspaces SET recovery_phrase_hash = ? WHERE id = ?",
            (
                hash_secret(normalize_recovery_phrase(phrase)),
                workspace["id"],
            ),
        )

    return {
        "recovery_phrase": phrase,
        "message": "Save this recovery phrase securely. It will only be shown once.",
    }


@router.post("/access")
def access_workspace(payload: WorkspaceAccess, request: Request):
    enforce_rate_limit(request, "login", 10, 900)
    code_hash = hash_secret(payload.access_code.strip().upper())

    with db() as conn:
        workspace = conn.execute(
            """
            SELECT id, name
            FROM workspaces
            WHERE access_code_hash = ? AND active = 1
            """,
            (code_hash,),
        ).fetchone()

        if workspace is None:
            return JSONResponse(
                status_code=401,
                content={"detail": "Invalid workspace access code"},
            )

        token = secrets.token_urlsafe(48)
        created_at = datetime.now(timezone.utc)
        expires_at = created_at + timedelta(days=30)

        conn.execute(
            """
            INSERT INTO workspace_sessions
            (workspace_id, token_hash, created_at, expires_at)
            VALUES (?, ?, ?, ?)
            """,
            (
                workspace["id"],
                hash_secret(token),
                created_at.isoformat(),
                expires_at.isoformat(),
            ),
        )

    return {
        "workspace_id": workspace["id"],
        "workspace_name": workspace["name"],
        "session_token": token,
        "expires_at": expires_at.isoformat(),
    }


@router.get("/me")
def current_workspace(request: Request):
    workspace = getattr(request.state, "workspace", None)

    if workspace is None:
        return JSONResponse(
            status_code=401,
            content={"detail": "Not authenticated"},
        )

    return {
        "workspace_id": workspace["id"],
        "workspace_name": workspace["name"],
    }


@router.patch("/me")
def rename_workspace(payload: WorkspaceRename, request: Request):
    workspace = getattr(request.state, "workspace", None)
    if workspace is None:
        return JSONResponse(status_code=401, content={"detail": "Not authenticated"})

    name = payload.name.strip()
    if len(name) < 2:
        raise HTTPException(status_code=400, detail="Workspace name must contain at least 2 characters")

    with db() as conn:
        conn.execute(
            "UPDATE workspaces SET name = ? WHERE id = ?",
            (name, workspace["id"]),
        )

    return {"workspace_id": workspace["id"], "workspace_name": name}


@router.post("/logout")
def logout_workspace(request: Request):
    token = request.headers.get("X-ELIO-Session", "").strip()
    if not token:
        return JSONResponse(status_code=401, content={"detail": "Session required"})

    with db() as conn:
        conn.execute(
            "UPDATE workspace_sessions SET active = 0 WHERE token_hash = ?",
            (hash_secret(token),),
        )

    return {"status": "signed_out"}


@router.post("/rotate-access-code")
def rotate_access_code(request: Request):
    workspace = getattr(request.state, "workspace", None)

    if workspace is None:
        return JSONResponse(
            status_code=401,
            content={"detail": "Workspace session required"},
        )

    new_code = generate_access_code()

    with db() as conn:
        conn.execute(
            """
            UPDATE workspaces
            SET access_code_hash = ?
            WHERE id = ?
            """,
            (hash_secret(new_code), workspace["id"]),
        )

        conn.execute(
            """
            UPDATE workspace_sessions
            SET active = 0
            WHERE workspace_id = ?
            """,
            (workspace["id"],),
        )

    return {
        "workspace_id": workspace["id"],
        "new_access_code": new_code,
        "message": "Your access code has been rotated. All previous sessions have been revoked. Save the new code securely.",
    }


async def workspace_middleware(request: Request, call_next):
    path = request.url.path

    protected = (
        path == "/missions"
        or path.startswith("/missions/")
        or path == "/incidents"
        or path.startswith("/incidents/")
        or path == "/notifications"
        or path == "/workspaces/me"
        or path == "/workspaces/rotate-access-code"
        or path == "/workspaces/recovery/rotate"
        or path == "/workspaces/logout"
    )

    if not protected:
        return await call_next(request)

    token = request.headers.get("X-ELIO-Session", "").strip()

    if not token:
        return JSONResponse(
            status_code=401,
            content={"detail": "Workspace session required"},
        )

    with db() as conn:
        session = conn.execute(
            """
            SELECT w.id, w.name
            FROM workspace_sessions s
            JOIN workspaces w ON w.id = s.workspace_id
            WHERE s.token_hash = ?
              AND s.active = 1
              AND w.active = 1
              AND s.expires_at > ?
            """,
            (
                hash_secret(token),
                datetime.now(timezone.utc).isoformat(),
            ),
        ).fetchone()

        if session is None:
            return JSONResponse(
                status_code=401,
                content={"detail": "Invalid or expired workspace session"},
            )

        if path.startswith("/missions/"):
            parts = path.strip("/").split("/")

            try:
                mission_id = int(parts[1])
            except (IndexError, ValueError):
                return JSONResponse(
                    status_code=404,
                    content={"detail": "Mission not found"},
                )

            mission = conn.execute(
                """
                SELECT id FROM missions
                WHERE id = ? AND workspace_id = ?
                """,
                (mission_id, session["id"]),
            ).fetchone()

            if mission is None:
                return JSONResponse(
                    status_code=404,
                    content={"detail": "Mission not found"},
                )

        elif path.startswith("/incidents/"):
            parts = path.strip("/").split("/")

            try:
                incident_id = int(parts[1])
            except (IndexError, ValueError):
                return JSONResponse(
                    status_code=404,
                    content={"detail": "Incident not found"},
                )

            incident = conn.execute(
                """
                SELECT i.id
                FROM incidents i
                JOIN missions m ON m.id = i.mission_id
                WHERE i.id = ? AND m.workspace_id = ?

                UNION

                SELECT ei.id
                FROM endpoint_incidents ei
                JOIN missions m ON m.id = ei.mission_id
                WHERE ei.id = ? AND m.workspace_id = ?

                LIMIT 1
                """,
                (
                    incident_id,
                    session["id"],
                    incident_id,
                    session["id"],
                ),
            ).fetchone()

            if incident is None:
                return JSONResponse(
                    status_code=404,
                    content={"detail": "Incident not found"},
                )

        request.state.workspace = session

    return await call_next(request)


def install_workspace_auth(app):
    initialize_workspace_database()
    app.include_router(router)
    app.middleware("http")(workspace_middleware)
