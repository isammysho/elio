import sys
import time
import traceback

from app.correlation import initialize_correlation_table, correlate_incidents

from app.main import (
    get_db,
    initialize_database,
    ensure_endpoint_monitoring_tables,
    check_saved_endpoint,
    deliver_notification,
    ensure_notification_outbox,
)

async def flush_notifications():
    import asyncio
    ensure_notification_outbox()
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM notification_outbox WHERE status IN (?, ?) ORDER BY id ASC LIMIT 10", ('pending', 'failed')
        ).fetchall()

    delivered = 0
    for row in rows:
        try:
            await deliver_notification(dict(row))
            with get_db() as conn:
                conn.execute(
                    "UPDATE notification_outbox SET status = sent, sent_at = ?, last_error = NULL WHERE id = ?",
                    (__import__(datetime).datetime.now(__import__(datetime).timezone.utc).isoformat(), row[id])
                )
            delivered += 1
        except Exception as exc:
            with get_db() as conn:
                conn.execute(
                    "UPDATE notification_outbox SET status = failed, attempts = attempts + 1, last_error = ? WHERE id = ?",
                    (str(exc)[:500], row[id])
                )
    print(f"Notifications delivered: {delivered}, pending/failed: {len(rows) - delivered}")


def run_cycle():
    initialize_database()
    ensure_endpoint_monitoring_tables()
    initialize_correlation_table()

    checked = 0
    skipped = 0
    failed = 0

    with get_db() as conn:
        missions = conn.execute(
            "SELECT id, interval_minutes FROM missions WHERE enabled = 1"
        ).fetchall()

        due_endpoints = []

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
                    due_endpoints.append((mission["id"], endpoint["id"]))
                else:
                    skipped += 1

    for mission_id, endpoint_id in due_endpoints:
        try:
            result = check_saved_endpoint(mission_id, endpoint_id)
            checked += 1

            print(
                f"Endpoint {endpoint_id}: "
                f"success={result.get(success)} "
                f"status={result.get(status_code)}"
            )
        except Exception as exc:
            failed += 1
            print(f"Endpoint {endpoint_id} execution error: {exc}")
            traceback.print_exc()

    correlation = correlate_incidents()
    print(f"Incident correlations created: {correlation['correlations_created']}")

    print(
        f"Monitoring cycle complete. "
        f"Checked: {checked}, skipped: {skipped}, failed: {failed}"
    )

    import asyncio
    asyncio.run(flush_notifications())

    return 1 if failed else 0

if __name__ == "__main__":
    sys.exit(run_cycle())
