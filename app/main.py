import asyncio
import httpx
import json
import os
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime, timezone, timedelta
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, HttpUrl

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)

DB_PATH = Path(os.getenv("API_SENTINEL_DB", str(DATA_DIR / "sentinel.db")))


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.row_factory = sqlite3.Row
    return conn


def initialize_database():
    # WAL improves concurrent database access.
    with sqlite3.connect(DB_PATH, timeout=30) as setup_conn:
        setup_conn.execute("PRAGMA journal_mode = WAL")
        setup_conn.execute("PRAGMA synchronous = NORMAL")
        setup_conn.execute("PRAGMA busy_timeout = 30000")

    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS missions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                target_url TEXT NOT NULL,
                interval_minutes INTEGER NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
        """)


@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize_database()
    scheduler_task = asyncio.create_task(scheduler_loop())
    notification_task = asyncio.create_task(notification_loop())
    try:
        yield
    finally:
        scheduler_task.cancel()
        notification_task.cancel()
        await asyncio.gather(
            scheduler_task, notification_task, return_exceptions=True
        )


app = FastAPI(
    title="ELIO",
    description="Your personal autonomous API reliability engineer.",
    version="0.1.0",
    lifespan=lifespan,
)


class MissionCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    target_url: HttpUrl
    interval_minutes: int = Field(default=5, ge=1, le=1440)


class MissionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    target_url: HttpUrl | None = None
    interval_minutes: int | None = Field(default=None, ge=1, le=1440)


@app.get("/health")
def health():
    return {
        "status": "operational",
        "service": "ELIO",
        "version": "0.1.0",
    }


@app.post("/missions", status_code=201)
def create_mission(mission: MissionCreate, request: Request):
    try:
        validate_target(str(mission.target_url))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    created_at = datetime.now(timezone.utc).isoformat()
    workspace_id = request.state.workspace["id"]

    with get_db() as conn:
        cursor = conn.execute(
            """
            INSERT INTO missions
            (name, target_url, interval_minutes, created_at, workspace_id)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                mission.name,
                str(mission.target_url),
                mission.interval_minutes,
                created_at,
                workspace_id,
            ),
        )
        mission_id = cursor.lastrowid

    return {
        "id": mission_id,
        "name": mission.name,
        "target_url": str(mission.target_url),
        "interval_minutes": mission.interval_minutes,
        "enabled": True,
        "created_at": created_at,
    }


@app.get("/missions")
def list_missions(request: Request):
    workspace_id = request.state.workspace["id"]

    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM missions WHERE workspace_id = ? ORDER BY id DESC",
            (workspace_id,),
        ).fetchall()

    return [dict(row) for row in rows]


@app.delete("/missions/{mission_id}")
def delete_mission(mission_id: int, request: Request):
    workspace_id = request.state.workspace["id"]

    with get_db() as conn:
        mission = conn.execute(
            "SELECT id FROM missions WHERE id = ? AND workspace_id = ?",
            (mission_id, workspace_id),
        ).fetchone()

        if mission is None:
            raise HTTPException(status_code=404, detail="Mission not found")

        # Remove endpoint-keyed schema records before deleting endpoints.
        conn.execute("""
            DELETE FROM endpoint_schema_changes
            WHERE endpoint_id IN (
                SELECT id FROM api_endpoints WHERE mission_id = ?
            )
        """, (mission_id,))

        conn.execute("""
            DELETE FROM endpoint_schema_baselines
            WHERE endpoint_id IN (
                SELECT id FROM api_endpoints WHERE mission_id = ?
            )
        """, (mission_id,))

        # Delete dependent records in a safe order.
        # Historical data is deliberately removed with the mission.
        deletions = [
            ("endpoint_investigations", "mission_id"),
            ("incident_correlations", "mission_id"),
            ("notification_outbox", "mission_id"),
            ("endpoint_incidents", "mission_id"),
            ("incidents", "mission_id"),
            ("endpoint_checks", "mission_id"),
            ("checks", "mission_id"),
            ("api_endpoints", "mission_id"),
        ]

        for table, column in deletions:
            conn.execute(
                f"DELETE FROM {table} WHERE {column} = ?",
                (mission_id,),
            )

        conn.execute(
            "DELETE FROM missions WHERE id = ? AND workspace_id = ?",
            (mission_id, workspace_id),
        )

    return {"status": "deleted", "mission_id": mission_id}


@app.patch("/missions/{mission_id}")
def update_mission(mission_id: int, updates: MissionUpdate):
    values = updates.model_dump(exclude_unset=True)

    if not values:
        raise HTTPException(status_code=400, detail="No changes provided")

    if any(value is None for value in values.values()):
        raise HTTPException(status_code=400, detail="Update values cannot be null")

    if "target_url" in values:
        try:
            validate_target(str(values["target_url"]))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        values["target_url"] = str(values["target_url"])

    allowed_fields = {"name", "target_url", "interval_minutes"}
    if not set(values).issubset(allowed_fields):
        raise HTTPException(status_code=400, detail="Invalid update fields")

    assignments = ", ".join(f"{field} = ?" for field in values)

    with get_db() as conn:
        cursor = conn.execute(
            f"UPDATE missions SET {assignments} WHERE id = ?",
            (*values.values(), mission_id),
        )

        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Mission not found")

        row = conn.execute(
            "SELECT * FROM missions WHERE id = ?", (mission_id,)
        ).fetchone()

    return dict(row)


@app.post("/missions/{mission_id}/toggle")
def toggle_mission(mission_id: int):
    with get_db() as conn:
        mission = conn.execute(
            "SELECT id, enabled FROM missions WHERE id = ?",
            (mission_id,),
        ).fetchone()

        if mission is None:
            raise HTTPException(status_code=404, detail="Mission not found")

        new_state = 0 if mission["enabled"] else 1

        conn.execute(
            "UPDATE missions SET enabled = ? WHERE id = ?",
            (new_state, mission_id),
        )

    return {
        "id": mission_id,
        "enabled": bool(new_state),
        "status": "resumed" if new_state else "paused",
    }


from app.monitor import check_endpoint, validate_target

@app.post("/missions/{mission_id}/check")
def run_mission_check(mission_id: int):
    with get_db() as conn:
        mission = conn.execute(
            "SELECT * FROM missions WHERE id = ?", (mission_id,)
        ).fetchone()

    if mission is None:
        raise HTTPException(status_code=404, detail="Mission not found")

    result = check_endpoint(mission["target_url"])

    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS checks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mission_id INTEGER NOT NULL,
                status_code INTEGER,
                latency_ms REAL NOT NULL,
                success INTEGER NOT NULL,
                error TEXT,
                checked_at REAL NOT NULL
            )
        """)
        conn.execute("""
            INSERT INTO checks
            (mission_id, status_code, latency_ms, success, error, checked_at)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (
            mission_id,
            result["status_code"],
            result["latency_ms"],
            int(result["success"]),
            result["error"],
            result["checked_at"],
        ))

    result["incident"] = evaluate_incident(mission_id)
    return result

@app.get("/missions/{mission_id}/history")
def mission_history(mission_id: int, limit: int = 50):
    limit = max(1, min(limit, 200))

    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT * FROM checks
            WHERE mission_id = ?
            ORDER BY id DESC LIMIT ?
            """,
            (mission_id, limit),
        ).fetchall()

    return [dict(row) for row in rows]

def evaluate_incident(mission_id: int):
    with get_db() as conn:
        mission = conn.execute(
            "SELECT id FROM missions WHERE id = ?", (mission_id,)
        ).fetchone()

        if mission is None:
            raise HTTPException(status_code=404, detail="Mission not found")

        check = conn.execute(
            "SELECT * FROM checks WHERE mission_id = ? ORDER BY id DESC LIMIT 1",
            (mission_id,),
        ).fetchone()

        if check is None:
            raise HTTPException(status_code=404, detail="No monitoring checks found")

        conn.execute("""
            CREATE TABLE IF NOT EXISTS incidents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mission_id INTEGER NOT NULL,
                check_id INTEGER NOT NULL,
                severity TEXT NOT NULL,
                title TEXT NOT NULL,
                details TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT open,
                created_at TEXT NOT NULL,
                resolved_at TEXT
            )
        """)

        active = conn.execute(
            "SELECT * FROM incidents WHERE mission_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1",
            (mission_id,),
        ).fetchone()

        failed = not bool(check["success"])
        slow = check["latency_ms"] > 2000

        if failed or slow:
            severity = "critical" if failed else "warning"
            title = "API availability failure" if failed else "High API latency"
            details = (
                check["error"] or f"HTTP {check[status_code]}; latency {check[latency_ms]} ms"
            )

            if active:
                conn.execute(
                    "UPDATE incidents SET check_id = ?, severity = ?, details = ? WHERE id = ?",
                    (check["id"], severity, details, active["id"]),
                )
                incident_id = active["id"]
                action = "updated"
            else:
                cursor = conn.execute("""
                    INSERT INTO incidents
                    (mission_id, check_id, severity, title, details, status, created_at)
                    VALUES (?, ?, ?, ?, ?, open, ?)
                """, (
                    mission_id, check["id"], severity, title, details,
                    datetime.now(timezone.utc).isoformat(),
                ))
                incident_id = cursor.lastrowid
                action = "created"

            return {
                "incident_id": incident_id,
                "action": action,
                "status": "open",
                "severity": severity,
                "title": title,
                "details": details,
            }

        if active:
            resolved_at = datetime.now(timezone.utc).isoformat()
            conn.execute(
                "UPDATE incidents SET status = resolved, resolved_at = ? WHERE id = ?",
                (resolved_at, active["id"]),
            )
            return {
                "incident_id": active["id"],
                "action": "resolved",
                "status": "resolved",
                "resolved_at": resolved_at,
            }

        return {"action": "none", "status": "healthy", "message": "No incident detected"}


@app.post("/missions/{mission_id}/detect")
def detect_incident(mission_id: int):
    with get_db() as conn:
        exists = conn.execute("SELECT id FROM missions WHERE id = ?", (mission_id,)).fetchone()
    if exists is None:
        raise HTTPException(status_code=404, detail="Mission not found")
    return evaluate_incident(mission_id)


@app.get("/missions/{mission_id}/incidents")
def list_incidents(mission_id: int):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM incidents WHERE mission_id = ? ORDER BY id DESC",
            (mission_id,),
        ).fetchall()

    return [dict(row) for row in rows]


# API ENDPOINT MANAGEMENT

class EndpointCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    path: str = Field(min_length=1, max_length=2048)
    method: str = Field(default="GET", pattern="^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$")
    target_url: HttpUrl
    connector_id: str | None = None


def ensure_endpoints_table():
    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS api_endpoints (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mission_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                path TEXT NOT NULL,
                method TEXT NOT NULL DEFAULT "GET",
                target_url TEXT NOT NULL,
                connector_id TEXT,
                enabled INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                UNIQUE(mission_id, method, target_url)
            )
        """)


@app.post("/missions/{mission_id}/endpoints", status_code=201)
def add_endpoint(mission_id: int, endpoint: EndpointCreate):
    ensure_endpoints_table()

    try:
        validate_target(str(endpoint.target_url))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    with get_db() as conn:
        mission = conn.execute(
            "SELECT id FROM missions WHERE id = ?", (mission_id,)
        ).fetchone()

        if mission is None:
            raise HTTPException(status_code=404, detail="Mission not found")

        try:
            cursor = conn.execute("""
                INSERT INTO api_endpoints
                (mission_id, name, path, method, target_url, connector_id, enabled, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?)
            """, (
                mission_id,
                endpoint.name,
                endpoint.path,
                endpoint.method,
                str(endpoint.target_url),
                endpoint.connector_id,
                datetime.now(timezone.utc).isoformat(),
            ))
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="Endpoint already exists")

        return {
            "id": cursor.lastrowid,
            "mission_id": mission_id,
            **endpoint.model_dump(mode="json"),
            "enabled": True,
        }


@app.get("/missions/{mission_id}/endpoints")
def list_endpoints(mission_id: int):
    ensure_endpoints_table()

    with get_db() as conn:
        mission = conn.execute(
            "SELECT id FROM missions WHERE id = ?", (mission_id,)
        ).fetchone()

        if mission is None:
            raise HTTPException(status_code=404, detail="Mission not found")

        rows = conn.execute(
            "SELECT * FROM api_endpoints WHERE mission_id = ? ORDER BY id",
            (mission_id,),
        ).fetchall()

    return [dict(row) for row in rows]


@app.post("/missions/{mission_id}/endpoints/{endpoint_id}/toggle")
def toggle_endpoint(mission_id: int, endpoint_id: int):
    ensure_endpoints_table()

    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM api_endpoints WHERE id = ? AND mission_id = ?",
            (endpoint_id, mission_id),
        ).fetchone()

        if row is None:
            raise HTTPException(status_code=404, detail="Endpoint not found")

        enabled = 0 if row["enabled"] else 1
        conn.execute(
            "UPDATE api_endpoints SET enabled = ? WHERE id = ?",
            (enabled, endpoint_id),
        )

    return {"id": endpoint_id, "enabled": bool(enabled)}



class EndpointUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    path: str | None = Field(default=None, min_length=1, max_length=2048)
    method: str | None = Field(
        default=None,
        pattern="^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$"
    )
    target_url: HttpUrl | None = None


@app.patch("/missions/{mission_id}/endpoints/{endpoint_id}")
def update_endpoint(
    mission_id: int,
    endpoint_id: int,
    update: EndpointUpdate,
):
    changes = update.model_dump(exclude_unset=True)

    if not changes or any(value is None for value in changes.values()):
        raise HTTPException(status_code=400, detail="Provide valid endpoint fields")

    if "target_url" in changes:
        try:
            validate_target(str(changes["target_url"]))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    with get_db() as conn:
        row = conn.execute(
            "SELECT id FROM api_endpoints WHERE id = ? AND mission_id = ?",
            (endpoint_id, mission_id),
        ).fetchone()

        if row is None:
            raise HTTPException(status_code=404, detail="Endpoint not found")

        assignments = ", ".join(f"{key} = ?" for key in changes)
        values = [
            str(value) if key == "target_url" else value
            for key, value in changes.items()
        ]

        try:
            conn.execute(
                f"UPDATE api_endpoints SET {assignments} WHERE id = ? AND mission_id = ?",
                (*values, endpoint_id, mission_id),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="Endpoint already exists")

        updated = conn.execute(
            "SELECT * FROM api_endpoints WHERE id = ?",
            (endpoint_id,),
        ).fetchone()

    return dict(updated)


@app.delete("/missions/{mission_id}/endpoints/{endpoint_id}")
def delete_endpoint(mission_id: int, endpoint_id: int):
    with get_db() as conn:
        row = conn.execute(
            "SELECT id FROM api_endpoints WHERE id = ? AND mission_id = ?",
            (endpoint_id, mission_id),
        ).fetchone()

        if row is None:
            raise HTTPException(status_code=404, detail="Endpoint not found")

        # Preserve monitoring checks and incident records as historical data.
        conn.execute(
            "DELETE FROM api_endpoints WHERE id = ? AND mission_id = ?",
            (endpoint_id, mission_id),
        )

    return {"status": "deleted", "endpoint_id": endpoint_id}


# OPENAPI / SWAGGER DISCOVERY

from urllib.parse import urljoin
from app.monitor import validate_target


class DiscoveryRequest(BaseModel):
    base_url: HttpUrl


@app.post("/missions/{mission_id}/discover")
def discover_endpoints(mission_id: int, request: DiscoveryRequest):
    ensure_endpoints_table()

    base_url = str(request.base_url).rstrip("/") + "/"

    with get_db() as conn:
        mission = conn.execute(
            "SELECT id FROM missions WHERE id = ?", (mission_id,)
        ).fetchone()

    if mission is None:
        raise HTTPException(status_code=404, detail="Mission not found")

    candidates = [
        "openapi.json",
        "swagger.json",
        "api-docs",
        "v3/api-docs",
        "api/openapi.json",
        "docs/openapi.json",
    ]

    spec = None
    spec_url = None

    for candidate in candidates:
        url = urljoin(base_url, candidate)

        try:
            validate_target(url)
            response = httpx.get(
                url,
                timeout=8.0,
                follow_redirects=False,
                trust_env=False,
            )

            if response.status_code == 200:
                data = response.json()
                if isinstance(data, dict) and (
                    "openapi" in data or "swagger" in data
                ):
                    spec = data
                    spec_url = url
                    break
        except (ValueError, httpx.HTTPError, json.JSONDecodeError):
            continue

    if spec is None:
        return {
            "status": "not_found",
            "message": "No OpenAPI or Swagger document found at the standard locations.",
            "checked_locations": candidates,
        }

    paths = spec.get("paths", {})
    discovered = []

    with get_db() as conn:
        for path, operations in paths.items():
            if not isinstance(operations, dict):
                continue

            for method, operation in operations.items():
                method = method.upper()

                if method not in {
                    "GET", "POST", "PUT", "PATCH",
                    "DELETE", "HEAD", "OPTIONS"
                }:
                    continue

                target_url = urljoin(base_url, path.lstrip("/"))
                name = (
                    operation.get("summary")
                    or operation.get("operationId")
                    or f"{method} {path}"
                )

                cursor = conn.execute("""
                    INSERT OR IGNORE INTO api_endpoints
                    (mission_id, name, path, method, target_url, enabled, created_at)
                    VALUES (?, ?, ?, ?, ?, 0, ?)
                """, (
                    mission_id,
                    name,
                    path,
                    method,
                    target_url,
                    datetime.now(timezone.utc).isoformat(),
                ))

                if cursor.rowcount:
                    discovered.append({
                        "name": name,
                        "path": path,
                        "method": method,
                        "target_url": target_url,
                    })

    return {
        "status": "success",
        "spec_url": spec_url,
        "total_documented": sum(
            len([
                method for method in operations
                if method.lower() in {
                    "get", "post", "put", "patch",
                    "delete", "head", "options"
                }
            ])
            for operations in paths.values()
            if isinstance(operations, dict)
        ),
        "newly_added": len(discovered),
        "endpoints": discovered,
    }


class EndpointSelection(BaseModel):
    endpoint_ids: list[int]


@app.post("/missions/{mission_id}/endpoints/select")
def select_endpoints(mission_id: int, selection: EndpointSelection):
    ensure_endpoints_table()

    with get_db() as conn:
        mission = conn.execute(
            "SELECT id FROM missions WHERE id = ?", (mission_id,)
        ).fetchone()

        if mission is None:
            raise HTTPException(status_code=404, detail="Mission not found")

        ids = list(set(selection.endpoint_ids))

        if ids:
            placeholders = ",".join("?" for _ in ids)
            rows = conn.execute(
                f"SELECT id FROM api_endpoints WHERE mission_id = ? AND id IN ({placeholders})",
                [mission_id, *ids],
            ).fetchall()

            if len(rows) != len(ids):
                raise HTTPException(status_code=400, detail="One or more endpoint IDs are invalid")

        conn.execute(
            "UPDATE api_endpoints SET enabled = 0 WHERE mission_id = ?",
            (mission_id,),
        )

        if ids:
            placeholders = ",".join("?" for _ in ids)
            conn.execute(
                f"UPDATE api_endpoints SET enabled = 1 WHERE mission_id = ? AND id IN ({placeholders})",
                [mission_id, *ids],
            )

    return {"mission_id": mission_id, "selected": len(ids), "enabled": ids}


def ensure_endpoint_monitoring_tables():
    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS endpoint_checks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mission_id INTEGER NOT NULL,
                endpoint_id INTEGER NOT NULL,
                status_code INTEGER,
                latency_ms REAL,
                success INTEGER NOT NULL,
                error TEXT,
                content_type TEXT,
                schema_fingerprint TEXT,
                schema_summary TEXT,
                checked_at REAL NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS endpoint_schema_baselines (
                endpoint_id INTEGER PRIMARY KEY,
                fingerprint TEXT NOT NULL,
                summary TEXT NOT NULL,
                updated_at REAL NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS endpoint_schema_changes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                endpoint_id INTEGER NOT NULL,
                check_id INTEGER NOT NULL,
                change_type TEXT NOT NULL,
                previous_schema TEXT,
                current_schema TEXT,
                detected_at REAL NOT NULL
            )
        """)


def classify_schema_change(previous_schema: str, current_schema: str):
    import json

    def flatten(value, prefix=""):
        fields = {}

        if isinstance(value, dict):
            if not value:
                fields[prefix or "$"] = "object"
            for key, child in value.items():
                path = f"{prefix}.{key}" if prefix else key
                fields.update(flatten(child, path))

        elif isinstance(value, list):
            if value:
                fields.update(flatten(value[0], f"{prefix}[]"))
            else:
                fields[prefix or "$"] = "empty_array"

        else:
            fields[prefix or "$"] = value

        return fields

    try:
        old = flatten(json.loads(previous_schema))
        new = flatten(json.loads(current_schema))

        removed = sorted(set(old) - set(new))
        added = sorted(set(new) - set(old))
        changed = sorted(
            key for key in set(old) & set(new)
            if old[key] != new[key]
        )

        breaking = bool(removed or changed)

        if breaking and added:
            classification = "mixed"
        elif breaking:
            classification = "breaking"
        elif added:
            classification = "non_breaking"
        else:
            classification = "uncertain"

        return {
            "classification": classification,
            "removed_fields": removed,
            "added_fields": added,
            "changed_fields": changed,
        }

    except (ValueError, TypeError):
        return {
            "classification": "uncertain",
            "removed_fields": [],
            "added_fields": [],
            "changed_fields": [],
        }


@app.post("/missions/{mission_id}/endpoints/{endpoint_id}/check")
def check_saved_endpoint(mission_id: int, endpoint_id: int):
    import time

    ensure_endpoint_monitoring_tables()

    with get_db() as conn:
        endpoint = conn.execute(
            """SELECT * FROM api_endpoints
               WHERE id = ? AND mission_id = ? AND enabled = 1""",
            (endpoint_id, mission_id),
        ).fetchone()

        if endpoint is None:
            raise HTTPException(
                status_code=404,
                detail="Enabled endpoint not found",
            )

        result = check_endpoint(
            endpoint["target_url"],
            connector_id=endpoint["connector_id"],
            method=endpoint["method"],
        )

        cursor = conn.execute("""
            INSERT INTO endpoint_checks (
                mission_id, endpoint_id, status_code, latency_ms,
                success, error, content_type, schema_fingerprint,
                schema_summary, checked_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            mission_id,
            endpoint_id,
            result["status_code"],
            result["latency_ms"],
            int(result["success"]),
            result["error"],
            result["content_type"],
            result["schema_fingerprint"],
            result["schema_summary"],
            result["checked_at"],
        ))
        check_id = cursor.lastrowid

        result["check_id"] = check_id
        result["endpoint_id"] = endpoint_id
        result["schema_change"] = {"action": "not_applicable"}

        fingerprint = result["schema_fingerprint"]
        summary = result["schema_summary"]

        if fingerprint and summary:
            baseline = conn.execute(
                "SELECT * FROM endpoint_schema_baselines WHERE endpoint_id = ?",
                (endpoint_id,),
            ).fetchone()

            if baseline is None:
                conn.execute("""
                    INSERT INTO endpoint_schema_baselines
                    (endpoint_id, fingerprint, summary, updated_at)
                    VALUES (?, ?, ?, ?)
                """, (endpoint_id, fingerprint, summary, time.time()))
                result["schema_change"] = {"action": "baseline_created"}

            elif baseline["fingerprint"] != fingerprint:
                conn.execute("""
                    INSERT INTO endpoint_schema_changes
                    (endpoint_id, check_id, change_type, previous_schema,
                     current_schema, detected_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                """, (
                    endpoint_id, check_id, "schema_changed",
                    baseline["summary"], summary, time.time(),
                ))
                conn.execute("""
                    UPDATE endpoint_schema_baselines
                    SET fingerprint = ?, summary = ?, updated_at = ?
                    WHERE endpoint_id = ?
                """, (fingerprint, summary, time.time(), endpoint_id))
                classification = classify_schema_change(
                    baseline["summary"], summary
                )

                result["schema_change"] = {
                    "action": "detected",
                    "type": "schema_changed",
                    **classification,
                    "message": "The endpoint response structure changed.",
                }

                assessment = assess_schema_impact(classification)
                details = (
                    f"Classification: {classification['classification']}\\n"
                    f"Severity: {assessment['severity'].upper()}\\n"
                    f"Removed fields: {', '.join(classification['removed_fields']) or 'None'}\\n"
                    f"Added fields: {', '.join(classification['added_fields']) or 'None'}\\n"
                    f"Changed fields: {', '.join(classification['changed_fields']) or 'None'}\\n"
                    f"Impact: {assessment['impact']}\\n"
                    f"Recommended actions: {'; '.join(assessment['recommended_actions'])}"
                )

                ensure_notification_outbox(conn)
                conn.execute("""
                    INSERT INTO notification_outbox
                    (mission_id, endpoint_id, incident_id, event, title, message, created_at)
                    VALUES (?, ?, 0, 'schema_changed', ?, ?, ?)
                """, (
                    mission_id,
                    endpoint_id,
                    f"API schema change: {classification['classification'].replace('_', ' ').upper()}",
                    details,
                    datetime.now(timezone.utc).isoformat(),
                ))
            else:
                result["schema_change"] = {"action": "unchanged"}

    result["incident"] = evaluate_endpoint_incident(mission_id, endpoint_id, result)

    if result["incident"]["action"] in ("created", "updated"):
        result["investigation"] = investigate_endpoint_incident(
            result["incident"]["incident_id"]
        )

    return result


@app.get("/missions/{mission_id}/endpoints/{endpoint_id}/history")
def endpoint_check_history(mission_id: int, endpoint_id: int, limit: int = 50):
    ensure_endpoint_monitoring_tables()

    with get_db() as conn:
        endpoint = conn.execute(
            "SELECT id FROM api_endpoints WHERE id = ? AND mission_id = ?",
            (endpoint_id, mission_id),
        ).fetchone()

        if endpoint is None:
            raise HTTPException(status_code=404, detail="Endpoint not found")

        rows = conn.execute("""
            SELECT * FROM endpoint_checks
            WHERE mission_id = ? AND endpoint_id = ?
            ORDER BY id DESC LIMIT ?
        """, (mission_id, endpoint_id, max(1, min(limit, 200)))).fetchall()

    return [dict(row) for row in rows]


@app.get("/missions/{mission_id}/endpoints/{endpoint_id}/schema-changes")
def endpoint_schema_history(mission_id: int, endpoint_id: int):
    ensure_endpoint_monitoring_tables()

    with get_db() as conn:
        endpoint = conn.execute(
            "SELECT id FROM api_endpoints WHERE id = ? AND mission_id = ?",
            (endpoint_id, mission_id),
        ).fetchone()

        if endpoint is None:
            raise HTTPException(status_code=404, detail="Endpoint not found")

        rows = conn.execute("""
            SELECT * FROM endpoint_schema_changes
            WHERE endpoint_id = ?
            ORDER BY id DESC LIMIT 100
        """, (endpoint_id,)).fetchall()

    return [dict(row) for row in rows]


async def scheduler_loop():
    import time

    ensure_endpoint_monitoring_tables()

    while True:
        try:
            with get_db() as conn:
                missions = conn.execute(
                    "SELECT id, interval_minutes FROM missions WHERE enabled = 1"
                ).fetchall()

                for mission in missions:
                    endpoints = conn.execute(
                        """SELECT id FROM api_endpoints
                           WHERE mission_id = ? AND enabled = 1""",
                        (mission["id"],),
                    ).fetchall()

                    for endpoint in endpoints:
                        last = conn.execute(
                            """SELECT checked_at FROM endpoint_checks
                               WHERE endpoint_id = ?
                               ORDER BY id DESC LIMIT 1""",
                            (endpoint["id"],),
                        ).fetchone()

                        interval = max(1, mission["interval_minutes"]) * 60

                        if last is None or time.time() - last["checked_at"] >= interval:
                            try:
                                await asyncio.to_thread(
                                    check_saved_endpoint,
                                    mission["id"],
                                    endpoint["id"],
                                )
                            except Exception as exc:
                                print(
                                    f"Scheduled check failed for endpoint "
                                    f"{endpoint["id"]}: {exc}"
                                )

        except Exception as exc:
            import traceback; traceback.print_exc()

        await asyncio.sleep(15)




def get_latency_baseline(conn, endpoint_id: int):
    rows = conn.execute("""
        SELECT latency_ms FROM endpoint_checks
        WHERE endpoint_id = ? AND success = 1 AND latency_ms IS NOT NULL
        ORDER BY id DESC LIMIT 20
    """, (endpoint_id,)).fetchall()

    values = sorted(row["latency_ms"] for row in rows)
    if len(values) < 5:
        return None

    middle = len(values) // 2
    if len(values) % 2:
        return values[middle]
    return (values[middle - 1] + values[middle]) / 2


def evaluate_endpoint_incident(mission_id: int, endpoint_id: int, result: dict):
    now = datetime.now(timezone.utc).isoformat()

    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS endpoint_incidents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mission_id INTEGER NOT NULL,
                endpoint_id INTEGER NOT NULL,
                check_id INTEGER NOT NULL,
                severity TEXT NOT NULL,
                title TEXT NOT NULL,
                details TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                resolved_at TEXT
            )
        """)

        active = conn.execute(
            """SELECT * FROM endpoint_incidents
               WHERE endpoint_id = ? AND status = 'open'
               ORDER BY id DESC LIMIT 1""",
            (endpoint_id,),
        ).fetchone()

        failed = not result["success"]
        latency = result.get("latency_ms")
        baseline = get_latency_baseline(conn, endpoint_id) if result["success"] else None

        slow = (
            latency is not None
            and baseline is not None
            and latency > 2000
            and latency > baseline * 3
        )

        if slow and not active:
            previous = conn.execute("""
                SELECT success, latency_ms FROM endpoint_checks
                WHERE endpoint_id = ? AND id != ?
                ORDER BY id DESC LIMIT 1
            """, (endpoint_id, result["check_id"])).fetchone()

            slow = (
                previous is not None
                and previous["success"]
                and previous["latency_ms"] is not None
                and previous["latency_ms"] > 2000
                and previous["latency_ms"] > baseline * 3
            )

        if failed or slow:
            severity = "critical" if failed else "warning"
            title = "Endpoint availability failure" if failed else "Unusual endpoint latency"
            details = result.get("error") or (
                f"HTTP {result.get('status_code')}; latency {latency} ms; "
                f"baseline {round(baseline, 2) if baseline is not None else 'unknown'} ms"
            )

            if active:
                conn.execute(
                    """UPDATE endpoint_incidents
                       SET check_id = ?, severity = ?, details = ?, updated_at = ?
                       WHERE id = ?""",
                    (result["check_id"], severity, details, now, active["id"]),
                )
                return {
                    "incident_id": active["id"],
                    "action": "updated",
                    "status": "open",
                    "severity": severity,
                    "title": title,
                    "details": details,
                }

            cursor = conn.execute(
                """INSERT INTO endpoint_incidents
                   (mission_id, endpoint_id, check_id, severity, title,
                    details, status, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)""",
                (mission_id, endpoint_id, result["check_id"], severity,
                 title, details, now, now),
            )

            ensure_notification_outbox(conn)
            conn.execute("""
                INSERT INTO notification_outbox
                (mission_id, endpoint_id, incident_id, event, title, message, created_at)
                VALUES (?, ?, ?, 'incident_opened', ?, ?, ?)
            """, (mission_id, endpoint_id, cursor.lastrowid, title, details, now))

            return {
                "incident_id": cursor.lastrowid,
                "action": "created",
                "status": "open",
                "severity": severity,
                "title": title,
                "details": details,
            }

        if active:
            conn.execute(
                """UPDATE endpoint_incidents
                   SET status = 'resolved', updated_at = ?, resolved_at = ?,
                       check_id = ?
                   WHERE id = ?""",
                (now, now, result["check_id"], active["id"]),
            )

            ensure_notification_outbox(conn)
            conn.execute("""
                INSERT INTO notification_outbox
                (mission_id, endpoint_id, incident_id, event, title, message, created_at)
                VALUES (?, ?, ?, 'incident_resolved', ?, ?, ?)
            """, (
                mission_id, endpoint_id, active["id"],
                "Endpoint recovered",
                "The endpoint has returned to a healthy state.",
                now,
            ))

            return {
                "incident_id": active["id"],
                "action": "resolved",
                "status": "resolved",
                "resolved_at": now,
            }

        return {"action": "none", "status": "healthy"}


@app.get("/missions/{mission_id}/endpoints/{endpoint_id}/incidents")
def list_endpoint_incidents(mission_id: int, endpoint_id: int):
    with get_db() as conn:
        rows = conn.execute(
            """SELECT * FROM endpoint_incidents
               WHERE mission_id = ? AND endpoint_id = ?
               ORDER BY id DESC LIMIT 100""",
            (mission_id, endpoint_id),
        ).fetchall()

    return [dict(row) for row in rows]




def investigate_endpoint_incident(incident_id: int):
    now = datetime.now(timezone.utc).isoformat()

    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS endpoint_investigations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incident_id INTEGER NOT NULL UNIQUE,
                mission_id INTEGER NOT NULL,
                endpoint_id INTEGER NOT NULL,
                likely_cause TEXT NOT NULL,
                confidence TEXT NOT NULL,
                summary TEXT NOT NULL,
                evidence TEXT NOT NULL,
                recommendations TEXT NOT NULL,
                investigated_at TEXT NOT NULL
            )
        """)

        incident = conn.execute("""
            SELECT * FROM endpoint_incidents WHERE id = ?
        """, (incident_id,)).fetchone()

        if incident is None:
            raise HTTPException(status_code=404, detail="Incident not found")

        checks = conn.execute("""
            SELECT * FROM endpoint_checks
            WHERE endpoint_id = ?
            ORDER BY id DESC LIMIT 10
        """, (incident["endpoint_id"],)).fetchall()

        latest = checks[0] if checks else None
        evidence = []
        recommendations = []

        if latest is None:
            cause = "insufficient_evidence"
            confidence = "low"
            summary = "No endpoint check history was available for investigation."
            evidence.append("No recorded endpoint checks were found.")
            recommendations.append("Run another endpoint check to collect evidence.")

        elif not latest["success"]:
            status = latest["status_code"]
            error = latest["error"] or "No error message recorded."

            evidence.append(f"Latest check failed: {error}")
            evidence.append(f"HTTP status: {status if status is not None else 'unavailable'}")

            if status is not None and status >= 500:
                cause = "upstream_server_error"
                confidence = "high"
                summary = "The upstream API returned a server-side error."
                recommendations.extend([
                    "Inspect the API provider's service health.",
                    "Review recent server-side deployments and logs."
                ])
            elif status is not None and status >= 400:
                cause = "client_or_authentication_error"
                confidence = "medium"
                summary = "The API rejected the request or its credentials."
                recommendations.extend([
                    "Check authentication and authorization configuration.",
                    "Verify the endpoint path, parameters, and request permissions."
                ])
            else:
                cause = "availability_or_transport_failure"
                confidence = "medium"
                summary = "The endpoint check failed without a confirmed HTTP server response."
                recommendations.extend([
                    "Check DNS resolution, TLS connectivity, and provider availability.",
                    "Retry the endpoint and compare the resulting error."
                ])

        else:
            cause = "insufficient_evidence"
            confidence = "low"
            summary = "The latest check succeeded. Available evidence does not establish a definitive cause."

            evidence.append(
                f"Latest check succeeded with HTTP {latest['status_code']}."
            )

            if latest["latency_ms"] is not None:
                evidence.append(f"Latest latency: {latest['latency_ms']} ms.")

            baseline = get_latency_baseline(conn, incident["endpoint_id"])
            if baseline is not None:
                evidence.append(f"Historical median latency: {round(baseline, 2)} ms.")

            recommendations.append(
                "Collect additional checks and compare them with the incident timeline."
            )

        changes = conn.execute("""
            SELECT change_type, previous_schema, current_schema, detected_at
            FROM endpoint_schema_changes
            WHERE endpoint_id = ?
            ORDER BY id DESC LIMIT 3
        """, (incident["endpoint_id"],)).fetchall()

        if changes:
            evidence.append(
                f"{len(changes)} recent schema change record(s) were found."
            )
            if cause == "insufficient_evidence":
                cause = "possible_api_schema_change"
                confidence = "low"
                summary = (
                    "Recent response-schema changes were detected, "
                    "but their relationship to the incident is unconfirmed."
                )
                recommendations.append(
                    "Compare the changed response fields with the affected client integration."
                )
        else:
            evidence.append("No recorded schema changes were found.")

        if len(checks) >= 2:
            failures = sum(1 for row in checks if not row["success"])
            evidence.append(
                f"{failures} of the latest {len(checks)} checks failed."
            )

        conn.execute("""
            INSERT INTO endpoint_investigations (
                incident_id, mission_id, endpoint_id, likely_cause,
                confidence, summary, evidence, recommendations, investigated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(incident_id) DO UPDATE SET
                likely_cause = excluded.likely_cause,
                confidence = excluded.confidence,
                summary = excluded.summary,
                evidence = excluded.evidence,
                recommendations = excluded.recommendations,
                investigated_at = excluded.investigated_at
        """, (
            incident_id,
            incident["mission_id"],
            incident["endpoint_id"],
            cause,
            confidence,
            summary,
            json.dumps(evidence),
            json.dumps(recommendations),
            now,
        ))

        return {
            "incident_id": incident_id,
            "likely_cause": cause,
            "confidence": confidence,
            "summary": summary,
            "evidence": evidence,
            "recommendations": recommendations,
            "investigated_at": now,
        }


@app.get("/incidents/{incident_id}/investigation")
def get_incident_investigation(incident_id: int):
    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS endpoint_investigations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incident_id INTEGER NOT NULL UNIQUE,
                mission_id INTEGER NOT NULL,
                endpoint_id INTEGER NOT NULL,
                likely_cause TEXT NOT NULL,
                confidence TEXT NOT NULL,
                summary TEXT NOT NULL,
                evidence TEXT NOT NULL,
                recommendations TEXT NOT NULL,
                investigated_at TEXT NOT NULL
            )
        """)

        row = conn.execute("""
            SELECT * FROM endpoint_investigations
            WHERE incident_id = ?
        """, (incident_id,)).fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="Investigation not found")

    result = dict(row)
    result["evidence"] = json.loads(result["evidence"])
    result["recommendations"] = json.loads(result["recommendations"])
    return result


def ensure_notification_outbox(conn=None):
    own_connection = conn is None
    if own_connection:
        conn = get_db()

    conn.execute("""
        CREATE TABLE IF NOT EXISTS notification_outbox (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            mission_id INTEGER NOT NULL,
            endpoint_id INTEGER NOT NULL,
            incident_id INTEGER NOT NULL,
            event TEXT NOT NULL,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL,
            sent_at TEXT,
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            claimed_at TEXT,
            last_attempt_at TEXT
        )
    """)

    columns = {
        row["name"]
        for row in conn.execute(
            "PRAGMA table_info(notification_outbox)"
        ).fetchall()
    }

    migrations = {
        "attempts": "INTEGER NOT NULL DEFAULT 0",
        "last_error": "TEXT",
        "claimed_at": "TEXT",
        "last_attempt_at": "TEXT",
    }

    for column, definition in migrations.items():
        if column not in columns:
            conn.execute(
                f"ALTER TABLE notification_outbox "
                f"ADD COLUMN {column} {definition}"
            )

    if own_connection:
        conn.commit()
        conn.close()



def telegram_config():
    token = os.getenv("TELEGRAM_BOT_TOKEN")
    chat_id = os.getenv("TELEGRAM_CHAT_ID")

    if not token or not chat_id:
        env_file = BASE_DIR / ".env"
        if env_file.exists():
            for line in env_file.read_text().splitlines():
                if "=" not in line or line.lstrip().startswith("#"):
                    continue
                key, value = line.split("=", 1)
                if key == "TELEGRAM_BOT_TOKEN":
                    token = token or value.strip()
                elif key == "TELEGRAM_CHAT_ID":
                    chat_id = chat_id or value.strip()

    return token, chat_id


async def deliver_notification(row):
    from app.telegram_notifications import deliver_workspace_notification
    return await deliver_workspace_notification(row)


async def notification_loop():
    ensure_notification_outbox()

    while True:
        try:
            current = datetime.now(timezone.utc)
            current_iso = current.isoformat()
            stale_before = (
                current - timedelta(minutes=2)
            ).isoformat()

            # Recover jobs abandoned by a stopped worker.
            with get_db() as conn:
                conn.execute("""
                    UPDATE notification_outbox
                    SET status = 'failed',
                        last_error = 'Previous delivery worker stopped',
                        claimed_at = NULL
                    WHERE status = 'processing'
                      AND claimed_at < ?
                """, (stale_before,))

                rows = conn.execute("""
                    SELECT id, attempts, created_at, last_attempt_at
                    FROM notification_outbox
                    WHERE status IN ('pending', 'failed')
                    ORDER BY id ASC
                    LIMIT 10
                """).fetchall()

            for candidate in rows:
                delay = min(
                    900,
                    10 * (2 ** min(candidate["attempts"], 7))
                )

                previous_attempt = candidate["last_attempt_at"]

                if previous_attempt:
                    try:
                        previous_time = datetime.fromisoformat(
                            previous_attempt
                        )
                        if (current - previous_time).total_seconds() < delay:
                            continue
                    except ValueError:
                        pass

                # Atomically claim the notification.
                with get_db() as conn:
                    conn.execute("BEGIN IMMEDIATE")

                    claimed = conn.execute("""
                        UPDATE notification_outbox
                        SET status = 'processing',
                            claimed_at = ?,
                            last_attempt_at = ?
                        WHERE id = ?
                          AND status IN ('pending', 'failed')
                    """, (
                        current_iso,
                        current_iso,
                        candidate["id"],
                    ))

                    if claimed.rowcount != 1:
                        continue

                    row = conn.execute("""
                        SELECT * FROM notification_outbox
                        WHERE id = ?
                    """, (candidate["id"],)).fetchone()

                    notification = dict(row)

                try:
                    delivered = await deliver_notification(notification)

                    with get_db() as conn:
                        if delivered:
                            conn.execute("""
                                UPDATE notification_outbox
                                SET status = 'sent',
                                    sent_at = ?,
                                    last_error = NULL,
                                    claimed_at = NULL
                                WHERE id = ?
                                  AND status = 'processing'
                            """, (
                                datetime.now(timezone.utc).isoformat(),
                                notification["id"],
                            ))
                        else:
                            conn.execute("""
                                UPDATE notification_outbox
                                SET status = 'skipped',
                                    last_error = 'Telegram delivery skipped: no connection, disabled preference, or unsupported event',
                                    claimed_at = NULL
                                WHERE id = ?
                                  AND status = 'processing'
                            """, (notification["id"],))

                except Exception as exc:
                    with get_db() as conn:
                        conn.execute("""
                            UPDATE notification_outbox
                            SET status = 'failed',
                                attempts = attempts + 1,
                                last_error = ?,
                                claimed_at = NULL
                            WHERE id = ?
                              AND status = 'processing'
                        """, (
                            str(exc)[:500],
                            notification["id"],
                        ))

        except asyncio.CancelledError:
            raise
        except Exception:
            import traceback
            traceback.print_exc()

        await asyncio.sleep(10)

@app.get("/notifications")
def list_notifications(request: Request, limit: int = 50):
    ensure_notification_outbox()
    workspace_id = request.state.workspace["id"]

    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT
                n.*,
                m.name AS mission_name,
                e.name AS endpoint_name,
                e.path AS endpoint_path,
                e.method AS endpoint_method,
                e.target_url AS endpoint_url
            FROM notification_outbox n
            JOIN missions m ON m.id = n.mission_id
            LEFT JOIN api_endpoints e ON e.id = n.endpoint_id
            WHERE m.workspace_id = ?
            ORDER BY n.id DESC
            LIMIT ?
            """,
            (workspace_id, max(1, min(limit, 200))),
        ).fetchall()

    return [dict(row) for row in rows]

from app.change_intelligence import assess_schema_impact


@app.get("/missions/{mission_id}/endpoints/{endpoint_id}/change-impact")
def endpoint_change_impact(mission_id: int, endpoint_id: int):
    ensure_endpoint_monitoring_tables()

    with get_db() as conn:
        endpoint = conn.execute(
            "SELECT id FROM api_endpoints WHERE id = ? AND mission_id = ?",
            (endpoint_id, mission_id),
        ).fetchone()

        if endpoint is None:
            raise HTTPException(status_code=404, detail="Endpoint not found")

        change = conn.execute(
            """SELECT * FROM endpoint_schema_changes
               WHERE endpoint_id = ?
               ORDER BY id DESC LIMIT 1""",
            (endpoint_id,),
        ).fetchone()

    if change is None:
        return {"status": "no_schema_changes", "endpoint_id": endpoint_id}

    classification = classify_schema_change(
        change["previous_schema"],
        change["current_schema"],
    )

    assessment = assess_schema_impact(classification)

    return {
        "endpoint_id": endpoint_id,
        "change_id": change["id"],
        "detected_at": change["detected_at"],
        "assessment": assessment,
    }

from app.incident_reports import build_incident_report

@app.get("/incidents/{incident_id}/report-preview")
def incident_report_preview(incident_id: int):
    with get_db() as conn:
        incident = conn.execute(
            "SELECT * FROM endpoint_incidents WHERE id = ?",
            (incident_id,),
        ).fetchone()

        if incident is None:
            raise HTTPException(status_code=404, detail="Incident not found")

        investigation = conn.execute(
            "SELECT * FROM endpoint_investigations WHERE incident_id = ?",
            (incident_id,),
        ).fetchone()

    report = build_incident_report(
        dict(incident),
        dict(investigation) if investigation else None,
    )
    return {
        "incident_id": incident_id,
        "approval_required": True,
        "github_action": "No GitHub issue has been created.",
        "report_markdown": report,
    }


class GitHubIssueApproval(BaseModel):
    owner: str = Field(min_length=1, max_length=100)
    repo: str = Field(min_length=1, max_length=100)
    approved: bool = False


@app.post("/incidents/{incident_id}/github-issue")
async def publish_github_incident(
    incident_id: int,
    request: GitHubIssueApproval,
):
    if request.approved is not True:
        raise HTTPException(
            status_code=403,
            detail="Explicit approval is required.",
        )

    with get_db() as conn:
        incident = conn.execute(
            "SELECT * FROM endpoint_incidents WHERE id = ?",
            (incident_id,),
        ).fetchone()

        if incident is None:
            raise HTTPException(status_code=404, detail="Incident not found")

        investigation = conn.execute(
            "SELECT * FROM endpoint_investigations WHERE incident_id = ?",
            (incident_id,),
        ).fetchone()

    report = build_incident_report(
        dict(incident),
        dict(investigation) if investigation else None,
    )

    gateway = (
        "http://sprite.internal/v1/gateway/github/"
        "Dz-icVjgRdqYSOKLB-G_Ng"
    )

    payload = {
        "title": f"[ELIO] {incident[title]}",
        "body": report,
    }

    async with httpx.AsyncClient(
        timeout=30.0,
        trust_env=False,
    ) as client:
        response = await client.post(
            f"{gateway}/repos/{request.owner}/{request.repo}/issues",
            json=payload,
        )
        response.raise_for_status()
        issue = response.json()

    return {
        "status": "created",
        "incident_id": incident_id,
        "repository": f"{request.owner}/{request.repo}",
        "issue_number": issue.get("number"),
        "issue_url": issue.get("html_url"),
    }

# ELIO workspace authentication
from app.workspace_auth import install_workspace_auth

install_workspace_auth(app)

from app.telegram_notifications import router as telegram_router
app.include_router(telegram_router)

from app.chat import router as chat_router
app.include_router(chat_router)


# Browser access for the ELIO frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://http--api-sentinel--default--isammysho-gmail-com.sprites.app"
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-ELIO-Session"],
)
