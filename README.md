# ELIO

**Your personal API reliability agent.**

ELIO helps developers understand the health and behaviour of their APIs. It monitors selected endpoints, detects reliability issues and response changes, organizes incident evidence, and uses AI to help explain what happened and what to investigate next.

Rather than stopping at an uptime check, ELIO brings monitoring, incident intelligence, investigation, history, and notifications into one workspace.

## Why ELIO

API problems are not always simple outages. A service can become slow, return errors, or change its response structure in ways that affect the systems depending on it.

ELIO brings these signals together so developers can move from noticing a problem to understanding the available evidence.

Its core workflow combines:

- Continuous and manual endpoint checks.
- Incident detection and tracking.
- Response structure change detection.
- Evidence-grounded AI assistance.
- Telegram notifications and persistent event history.

## Core capabilities

### API monitoring

- Create API monitoring missions using an API's base URL.
- Discover documented endpoints from standard OpenAPI and Swagger specification locations.
- Select endpoints for monitoring.
- Run scheduled and manual checks.
- Track HTTP status, response latency, errors, and check history.

### Incident intelligence

- Detect failed API checks.
- Flag high response latency.
- Track open and resolved incidents.
- Store incident details and associated monitoring evidence.
- Identify possible shared failures when multiple affected endpoints use the same hostname within a recent time window.

Incident correlation is intended to highlight possible relationships for investigation. It does not establish a confirmed root cause.

### Response structure intelligence

ELIO inspects JSON responses and maintains structural baselines for monitored endpoints.

It can:

- Detect added, removed, and changed response fields.
- Classify observed changes as breaking, mixed, non-breaking, or uncertain.
- Provide impact assessments and recommended actions.

Schema assessments are structural heuristics. They are not a complete JSON Schema compatibility analysis and cannot establish how every downstream client will behave.

### AI-assisted investigation

ELIO includes a conversational assistant powered by the OpenAI API.

The assistant can use relevant evidence from the authenticated workspace, including:

- Monitoring missions and endpoints.
- Recent endpoint checks.
- Open and historical incidents.
- Existing investigations.
- Detected response structure changes.

It uses this evidence to explain API health, interpret incidents, distinguish observations from possible causes, and recommend practical next steps.

The assistant is advisory. It does not claim to repair, restart, or deploy services.

### Telegram notifications

Connect a Telegram account to a workspace to receive notifications for supported events:

- API downtime.
- Recovery.
- Latency alerts.
- Response structure changes.
- Incident reports.

Notification preferences can be configured in the workspace. Telegram is the delivery channel; ELIO also maintains monitoring and incident records in its own database.

### Private workspaces

- Create a private ELIO workspace.
- Access it using an ELIO Key.
- Use a recovery phrase to recover workspace access.
- Rotate workspace credentials and revoke existing sessions.
- Keep conversations and monitoring evidence associated with the authenticated workspace.

Save the ELIO Key and recovery phrase securely. They are not ordinary passwords that can simply be retrieved later.

## How it works

1. Create a workspace and securely save its ELIO Key and recovery phrase.
2. Create an API mission using the API's base URL.
3. Discover documented endpoints or add endpoints manually.
4. Select the endpoints to monitor.
5. ELIO runs checks and stores the results.
6. Incident and response-structure logic evaluates the monitoring evidence.
7. The AI assistant helps interpret the evidence and recommend next steps.
8. Telegram delivers supported alerts when the workspace has connected its Telegram account.

## Fly.io Sprites integration

ELIO runs in a Fly.io Sprite, providing a persistent Linux environment for its backend and frontend services.

It also uses a Sprites connector for supported external API access. The current integration includes a Taostats API demonstration, allowing ELIO to monitor a real external API through the connector-backed workflow.

The Sprite provides the execution environment; ELIO's monitoring and investigation features provide the API reliability workflow.

## Architecture

| Component | Technology | Responsibility |
|---|---|---|
| Backend API | Python, FastAPI | Workspace, mission, endpoint, and monitoring APIs |
| Monitoring | HTTPX | API requests and response measurements |
| Persistent storage | SQLite | Workspace data, checks, incidents, and history |
| AI assistant | OpenAI Responses API | Evidence-grounded conversational analysis |
| Notifications | Telegram Bot API | Workspace alerts |
| Frontend | Next.js, React, TypeScript | ELIO web application |
| Runtime | Fly.io Sprites | Persistent execution environment |
| External API access | Sprites connector | Connector-backed access for supported integrations |

## Project structure

```text
.
├── app/
│   ├── main.py
│   ├── monitor.py
│   ├── workspace_auth.py
│   ├── chat.py
│   ├── telegram_notifications.py
│   ├── change_intelligence.py
│   ├── correlation.py
│   └── incident_reports.py
├── web/
│   ├── app/
│   ├── public/
│   └── package.json
├── data/
├── requirements.txt
└── README.md
```

## Local development

### Requirements

- Python 3.11 or newer.
- Node.js compatible with the installed Next.js version.
- npm.
- An OpenAI API key for the AI assistant.
- Telegram bot credentials if Telegram notifications are required.

### Backend setup

Clone the repository:

```bash
git clone https://github.com/isammysho/elio.git
cd elio
```

Create and activate a Python virtual environment:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

Install the Python dependencies:

```bash
pip install -r requirements.txt
```

Create a `.env` file in the project root:

```env
OPENAI_API_KEY=your_openai_api_key
OPENAI_MODEL=gpt-4.1-mini

TELEGRAM_BOT_TOKEN=your_telegram_bot_token
TELEGRAM_BOT_USERNAME=your_telegram_bot_username
TELEGRAM_WEBHOOK_SECRET=your_telegram_webhook_secret

# Optional: custom SQLite database location
# API_SENTINEL_DB=data/sentinel.db
```

Start the backend:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8080
```

The API health endpoint is available at:

`http://localhost:8080/health`

Interactive API documentation is available at:

`http://localhost:8080/docs`

### Frontend setup

Open a second terminal from the project root:

```bash
cd web
npm install
npm run dev
```

The frontend development server is normally available at:

`http://localhost:3000`

The frontend README contains additional frontend-specific instructions.

## Configuration

| Variable | Purpose |
|---|---|
| `OPENAI_API_KEY` | Enables the ELIO AI assistant. |
| `OPENAI_MODEL` | Selects the OpenAI model. Defaults to `gpt-4.1-mini`. |
| `TELEGRAM_BOT_TOKEN` | Enables Telegram message delivery. |
| `TELEGRAM_BOT_USERNAME` | Telegram bot username used for workspace linking. |
| `TELEGRAM_WEBHOOK_SECRET` | Verifies Telegram webhook requests. |
| `API_SENTINEL_DB` | Optional custom SQLite database path. |

Keep secrets in environment variables or a protected `.env` file. Never commit credentials to source control.

## Security considerations

ELIO includes workspace authentication, session expiry, credential rotation, and request validation.

API target validation requires HTTPS and rejects targets resolving to non-public IP addresses. The monitoring client disables automatic redirects.

Workspace credentials, session tokens, Telegram credentials, and API data should be treated as sensitive. Do not expose them in logs, public demonstrations, issue reports, or source control.

The project is under active development. Review the implementation and deployment configuration before using it with sensitive production systems.

## Current limitations

- The current monitoring request implementation uses GET requests. Support for other HTTP methods should not be assumed just because endpoint discovery can identify them.
- Response structure comparison is heuristic and does not guarantee downstream compatibility.
- Incident correlation identifies possible shared failures based on hostname and timing. It does not establish a confirmed root cause.
- AI investigations are based on the evidence supplied to the assistant. Suggested causes are not automatically verified.
- The assistant provides recommendations and does not independently repair or deploy APIs.
- External connector support is currently limited to implemented integrations.
- Production deployment, monitoring coverage, and security controls should be reviewed before handling critical workloads.

## Development status

ELIO is an actively developed project built around the idea of a personal agent for API reliability.

Contributions, bug reports, and practical feedback are welcome.

## License

No license has been specified yet.
