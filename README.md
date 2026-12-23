# Ledger · Collections

Ledger is the frontend for ProcWing AI’s accounts receivable assignment. It brings disputed invoices, claimed payments, missed promises and unanswered final notices into a review queue. Reviewers can inspect the source email, make a case-specific decision and see the outcome in the invoice register and business activity history.

## Run locally

Requires Node.js 22.12+ and npm. The lockfile and CI use npm.

```sh
cd frontend
npm ci
npm run dev
```

Open the URL printed by Vite. The default is the **synthetic demo**, with no mailbox, LLM or backend connection. All actions in this mode are simulations. Changes persist in the current browser. **Settings → Reset demo data** restores the initial state.

## Use the supplied dataset privately

Extract the provided archive into a directory outside the repository. From `frontend/`:

```sh
npm run import:assignment -- /absolute/path/to/followup-agent-assignment
VITE_MOCK_DATASET=assignment npm run dev -- --host 127.0.0.1
```

Open the server using its loopback address. The import reads `invoices.csv`, `sample_replies.md` and `playbook.json`. It verifies consistent invoice IDs and creates an ignored file. Vite serves it through a loopback-only development endpoint and excludes it from production builds. The supplied archive contains 43 invoices, 20 customers, 41 example replies, and ₹98,88,360 in original balances. Cases, timestamps, promised deadlines and historical delivery states are scripted demonstration context. A reply in the archive can describe an alternative to the active simulated history for that invoice. Use a local browser profile for private data and clear its site storage when finished.

## Connect to FastAPI

Copy `frontend/.env.example` to `frontend/.env.local` and set:

```dotenv
VITE_DATA_MODE=live
VITE_API_BASE_URL=/api
```

For local cross-origin development, the base can be `http://127.0.0.1:8000/api` with narrowly configured backend CORS. The HTTP adapter uses same-origin credentials only. Serve the frontend and API on the same origin for authenticated use, and configure SPA fallback for page routes while routing `/api` to FastAPI. Live mode displays connection and API errors when the service is unavailable.

FastAPI, Gmail integration, scheduler, PostgreSQL, and Langfuse instrumentation are outside this frontend. The simulator runs deterministic scenarios on demand and displays schedules at the configured scale. It does not execute timers, ingest emails or run an AI agent. The initial lists use client-side sorting and filtering and are sized for the assignment dataset.

## Architecture

- `frontend/src/features/` contains the review queue, invoice register, activity and settings.
- `frontend/src/components/` contains shared controls, financial tables, invoice detail and conversation views.
- `frontend/src/lib/api/` defines the data boundary, with separate mock and HTTP adapters. `frontend/src/types/domain.ts` defines their shared contract.
- `frontend/src/lib/query/` owns cached server state, visible-tab polling and mutation invalidation. The same invalidation entry point can support future server-sent events.
- `docs/` holds the [FastAPI contract](docs/frontend-api-contract.md) and [UI design notes](docs/ui-design.md).

PostgreSQL is the future authoritative store. FastAPI business services validate decisions and return the updated state. Optional Langfuse URLs are passed through the business API for authorized viewers. The browser has no direct access to the database, Gmail or the model.

## Check and build

```sh
cd frontend
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Use `PLAYWRIGHT_CHROMIUM_PATH=/path/to/chromium npm run test:e2e` with an installed compatible Chromium. CI runs the locked install, type check, lint, unit tests, build and browser tests. The live-mode browser test deliberately makes the API unavailable.

## Publish privately

The selected `rrawat10/Invoice_Agent` remote is public. Keep the work local until you have created a **private** GitHub repository named `procwing-followup-agent`. With the implementation committed and the private destination verified, add that URL as a separate remote and push the local branch there. Keep the assignment archive, generated private dataset, build output, screenshots and credentials outside Git.
