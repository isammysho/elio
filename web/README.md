# ELIO Web

The web application for **ELIO**, a personal API reliability agent. The frontend gives workspace owners a place to manage API missions, review monitoring activity, investigate incidents, and configure their workspace.

## Technology stack

- **Next.js 16** with the App Router
- **React 19**
- **TypeScript**
- **Tailwind CSS 4**
- **Framer Motion** for interface animation
- **Lucide React** for icons

## Requirements

- Node.js
- npm

## Getting started

From the repository root, install the frontend dependencies:

```bash
cd web
npm install
```

Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available commands

| Command | Description |
|---|---|
| `npm run dev` | Start the local development server. |
| `npm run build` | Create an optimized production build. |
| `npm start` | Start the production server. |
| `npm run lint` | Run ESLint. |

## Main dashboard sections

- **Overview:** Review workspace monitoring activity and API health at a glance.
- **API Missions:** Create and manage monitored APIs and their selected endpoints.
- **History:** Review the chronological record of monitoring events and notifications.
- **Settings:** Manage workspace preferences and connected notification options.

## Backend connection

The frontend works with ELIO's FastAPI backend, maintained in the repository root under `app/`.

Run the backend separately when developing locally. See the root [README](../README.md) for backend installation, configuration, and startup instructions.

## Project structure

```text
web/
├── app/
│   ├── page.tsx
│   ├── start/
│   ├── dashboard/
│   ├── components/
│   └── globals.css
├── public/
├── package.json
└── tsconfig.json
```

## Development notes

- Keep frontend changes consistent with ELIO's shared visual identity and navigation.
- Keep workspace-specific data and authenticated actions connected to the backend rather than treating frontend state as the source of truth.
- Do not commit environment files, credentials, ELIO Keys, recovery phrases, or private workspace data.
