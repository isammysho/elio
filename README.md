# ELIO

**Your personal autonomous API reliability agent.**

ELIO monitors APIs, detects failures and response changes, investigates incidents, and keeps you informed.

## What ELIO does

- Discovers documented API endpoints through OpenAPI and Swagger specifications.
- Monitors selected endpoints on a schedule.
- Tracks HTTP status, response latency and JSON response structure.
- Detects response schema changes.
- Identifies availability and latency incidents.
- Groups related incidents.
- Generates evidence-based incident investigations and recommendations.
- Sends incident and recovery notifications through Telegram.
- Prepares incident reports for approval-gated GitHub publishing.
- Stores monitoring history and incident state in SQLite.

## Architecture

- Python and FastAPI
- SQLite for persistent state
- HTTPX for API requests
- Fly.io Sprites for persistent execution
- Telegram Bot API for notifications
- Fly Sprites connectors for external service access

## Project structure

```text
app/
  main.py
  monitor.py
  correlation.py
  change_intelligence.py
  incident_reports.py
run_monitoring_cycle.py
requirements.txt
```

## Local setup

Requires Python 3.11 or newer.

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create a `.env` file for your own Telegram configuration:

```env
TELEGRAM_BOT_TOKEN=your_bot_token
TELEGRAM_CHAT_ID=your_chat_id
```

Never commit `.env`, credentials, database files or private monitoring data.

Start the API:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8080
```

API documentation is available at `/docs` while the server is running.

## Current limitations

- Incident investigation currently uses deterministic rules, not a fully autonomous AI reasoning engine.
- API authentication and connector support are still being generalized.
- Schema compatibility assessments are structural heuristics, not complete JSON Schema compatibility guarantees.
- GitHub publishing requires explicit approval.
- Production readiness and multi-user isolation require further work.

## Project status

ELIO is under active development. Features and interfaces may change.

## Security

Do not expose API credentials, Telegram tokens, connector credentials or private incident data in logs, issues or source control.

## License

To be determined.
