import json
import time
from collections import defaultdict
from datetime import datetime
from urllib.parse import urlsplit

from app.main import get_db, ensure_notification_outbox


def initialize_correlation_table():
    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS incident_correlations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mission_id INTEGER NOT NULL,
                hostname TEXT NOT NULL,
                incident_ids TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT active,
                summary TEXT NOT NULL,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL,
                UNIQUE(mission_id, hostname, status)
            )
        """)


def correlate_incidents(window_minutes=10):
    cutoff = time.time() - window_minutes * 60
    groups = defaultdict(list)

    with get_db() as conn:
        ensure_notification_outbox(conn)

        rows = conn.execute("""
            SELECT i.id, i.mission_id, i.endpoint_id, i.severity,
                   i.title, i.details, i.updated_at, e.target_url
            FROM endpoint_incidents AS i
            JOIN api_endpoints AS e ON e.id = i.endpoint_id
            WHERE i.status = ?
        """, ("open",)).fetchall()

        for row in rows:
            try:
                updated = row["updated_at"]
                if isinstance(updated, (int, float)):
                    timestamp = float(updated)
                else:
                    timestamp = datetime.fromisoformat(updated).timestamp()

                if timestamp < cutoff:
                    continue

                hostname = urlsplit(row["target_url"]).hostname
                if hostname:
                    groups[(row["mission_id"], hostname)].append(dict(row))
            except (TypeError, ValueError):
                continue

        created = 0

        for (mission_id, hostname), incidents in groups.items():
            if len(incidents) < 2:
                continue

            incident_ids = sorted(item["id"] for item in incidents)

            existing = conn.execute("""
                SELECT id, incident_ids
                FROM incident_correlations
                WHERE mission_id = ? AND hostname = ? AND status = ?
            """, (mission_id, hostname, "active")).fetchone()

            if existing:
                previous = set(json.loads(existing["incident_ids"]))
                combined = sorted(previous.union(incident_ids))

                conn.execute("""
                    UPDATE incident_correlations
                    SET incident_ids = ?, updated_at = ?
                    WHERE id = ?
                """, (json.dumps(combined), time.time(), existing["id"]))
                continue

            summary = (
                f"{len(incidents)} endpoints have simultaneous open incidents "
                f"on {hostname}. A shared upstream cause may be responsible."
            )

            cursor = conn.execute("""
                INSERT INTO incident_correlations
                (mission_id, hostname, incident_ids, status, summary,
                 created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (
                mission_id,
                hostname,
                json.dumps(incident_ids),
                "active",
                summary,
                time.time(),
                time.time(),
            ))

            ensure_notification_outbox(conn)

            conn.execute("""
                INSERT INTO notification_outbox
                (mission_id, endpoint_id, incident_id, event, title,
                 message, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (
                mission_id,
                incidents[0]["endpoint_id"],
                incidents[0]["id"],
                "incident_correlated",
                f"ELIO detected a possible shared failure: {hostname}",
                summary + "\nIncident IDs: " + ", ".join(map(str, incident_ids)),
                datetime.now().astimezone().isoformat(),
            ))

            created += 1

    return {"correlations_created": created}
