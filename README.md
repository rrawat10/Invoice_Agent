# Ledger · Collections

Ledger reviews replies to overdue invoice reminders. PostgreSQL owns invoices, jobs and business history. A bounded Gemini agent investigates replies with read-only tools. FastAPI validates state changes and gives reviewers control over payment confirmation, disputes and closing invoices.

## Start Ledger

Requires Python 3.12+, uv, Node.js 22.12+, npm and PostgreSQL. Run the three services on loopback for the private assignment walkthrough.

```sh
cd backend
uv sync --locked
cp -n .env.example .env
chmod 600 .env
uv run alembic upgrade head
uv run python -m ledger.cli import /absolute/path/to/followup-agent-assignment
uv run uvicorn ledger.api:app --host 127.0.0.1 --port 8002
```

Before migrating, set `DATABASE_URL` in `backend/.env`. For hosted Supabase use the **Session pooler** connection string. Percent-encode the password component and set `sslrootcert` in the URI when your system needs the downloaded Supabase CA. The backend requires certificate and hostname verification for Supabase hosts.

`uv run alembic upgrade head` creates or updates Ledger's private database schema, including its invoice, job, email and review tables. Alembic tracks which revisions have been applied. The separate import command loads the assignment invoices. Keep the Ledger schema out of the Supabase Data API exposed-schema list.

From two more terminals:

```sh
cd backend
uv run python -m ledger.cli worker
```

```sh
cd frontend
npm ci
VITE_DATA_MODE=live VITE_API_BASE_URL=/api LEDGER_DEV_PROXY=http://127.0.0.1:8002 npm run dev -- --host 127.0.0.1
```

Open the loopback URL printed by Vite. The Vite proxy keeps API requests on the same origin. By default, the worker is paused and real outbound delivery is disabled. Start processing from **Settings**. Open a pending invoice and choose **Activate collections** to schedule it. Imported invoices stay pending until individually activated.

To view the existing synthetic frontend demo without a backend, run `npm run dev` from `frontend/` without the live environment variables. It uses local browser state. The assignment import above validates the original **43 invoices, 20 customers and ₹98,88,360**, and repeated imports preserve existing financial state.

## Authorize Gmail and enable real delivery

1. Keep the downloaded desktop OAuth client JSON in `.ledger-private/client_secret.json`. Configure `GMAIL_AGENT_ACCOUNT`, `GMAIL_CUSTOMER_ACCOUNT`, and `ALLOWED_TEST_RECIPIENTS` in `backend/.env`. Use only owned test inboxes and enable the Gmail API in the OAuth client’s Google Cloud project. If the consent screen is in testing, add both accounts as test users.
2. Run these commands on a trusted machine where you can complete the browser consent. The redirect returns to `localhost:8086`. Each command verifies the Google mailbox and writes a separate private OAuth token file.

   ```sh
   cd backend
   uv run python -m ledger.cli authorize agent
   uv run python -m ledger.cli authorize customer
   ```

3. Set `GEMINI_API_KEY` through a private environment binding or the ignored backend `.env`. Ledger also accepts the legacy `GOOGLE_API_KEY` name. Set `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL` if tracing is desired. The default Gemini model is configurable.
4. Verify **Settings → Mailbox integration** shows a successful sync. Set `OUTBOUND_EMAIL_ENABLED=true` in the backend environment and restart both FastAPI and the worker. In **Settings**, optionally choose accelerated timing before activation. Select an unstarted invoice and the authorized test inbox. Start processing if paused.

One customer test inbox can receive reminders for all demo customers. Reminder subjects contain both the invoice and customer, for example `Payment reminder: INV-104 [Customer: Example Supplies]`. To test a reply, use its Gmail thread or retain both identifiers in the subject.

Once Gmail has received the reminder, the customer test account can send one selected sample:

```sh
cd backend
uv run python -m ledger.cli demo-reply /absolute/path/to/followup-agent-assignment --sample NUMBER --invoice INV-NUMBER --send
```

The command uses the customer mailbox’s own thread and message IDs. It reads the resulting Ledger outcome after the normal worker processes the reply. The runtime worker uses only the agent token. Keep both OAuth token files, actual credentials and the assignment directory out of Git.

## Checks and walkthrough

```sh
cd backend
uv sync --locked
uv run ruff check .
uv run ruff format --check .
uv run ty check ledger
LEDGER_TEST_DATABASE_URL=postgresql://ledger:ledger@127.0.0.1:55432/ledger uv run python -m pytest
```

`LEDGER_TEST_DATABASE_URL` must point to a disposable local PostgreSQL instance. Set `LEDGER_ASSIGNMENT_TEST_DIR` to add the private dataset check. See [evaluation commands and measured results](docs/evaluation.md) and the [frontend HTTP contract](docs/frontend-api-contract.md).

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

For the interview, activate one invoice in accelerated mode, open the reminder in the customer inbox, submit a dispute from Gmail, review its source and resolve it in Ledger. Finish with the business activity record and the authorized Langfuse trace. Use a separate untouched invoice for the silence sequence. [Architecture, operational limits and troubleshooting](docs/backend-architecture.md)

Keep the public `Invoice_Agent` remote separate from private assignment data and credentials. The private local demonstration is loopback-based. For remote use, put both the frontend and API behind the same HTTPS origin and access control. The backend can enforce HTTP Basic reviewer access via `LEDGER_API_PASSWORD`. Production identity, finer-grained roles, monitoring and deployment remain separate work.
