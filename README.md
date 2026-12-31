# Ledger

**Invoice follow-up and collections review**

Ledger streamlines invoice follow-up and collections. It schedules reminders for overdue invoices, processes customer replies through Gmail, and records subsequent actions. Gemini analyzes replies, while the backend validates supporting evidence and enforces collection policy. Reviewers verify payments, resolve disputes, or close invoices.

When a customer reports a partial transfer and plans to pay the remainder later, Ledger pauses reminders and presents the original message, reported transfer, and outstanding balance for review. A customer statement alone never changes the invoice balance.

[Run locally](#run-locally) | [Connect Gmail](#connect-gmail) | [AI agent](#ai-agent) | [Memory](#memory) | [Architecture](#architecture) | [Troubleshooting](#troubleshooting)

## Explore the workspace

To explore the workspace with example records, start the frontend from the repository root.

```sh
cd frontend
npm ci
npm run dev -- --host 127.0.0.1
```

Open the URL displayed by Vite. **Demo mode** stores changes in browser storage and requires no database, mailbox, or model key.

| Workspace | What you can do |
| --- | --- |
| Overview | Check outstanding balances, upcoming commitments and collection activity. |
| Needs attention | Compare the customer's original message with the agent's assessment, then record a decision. |
| All invoices | Open an invoice to inspect its balance, follow-up schedule, conversation and history. |
| Activity | Follow reminders, inbound replies, changes of state and reviewer actions in order. |
| Agent runs | Inspect an attempt, its tools, proposed actions, validation result and trace when available. |
| Settings | Check processing, mailbox access, delivery permissions and the collection clock. |

## Run locally

Requirements: **Python 3.12–3.14**, [uv](https://docs.astral.sh/uv/), **Node.js 24.15+ (24.x)**, npm, and PostgreSQL. These instructions use a local PostgreSQL database and a same-origin Vite proxy. Each step identifies the working directory for its commands.

### 1. Prepare PostgreSQL and the backend

If a PostgreSQL database is already available, use its connection string. To create a local database, run this optional Docker command, which matches the development defaults in [backend/.env.example](backend/.env.example).

```sh
docker run --name ledger-postgres -e POSTGRES_USER=ledger -e POSTGRES_PASSWORD=ledger -e POSTGRES_DB=ledger -p 127.0.0.1:5432:5432 -v ledger-data:/var/lib/postgresql/data -d postgres:17
```

The example password is intended only for this loopback container. Wait until PostgreSQL accepts connections.

```sh
cd backend
uv sync --locked
```

Create `.env` from `.env.example` if it does not already exist. On Windows, use `Copy-Item .env.example .env`; on macOS or Linux, use `cp -n .env.example .env`. Keep configuration private and use the same settings for the API and worker.

| Backend setting | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. For Supabase, select the **Session pooler**. Encode special characters in the password component and supply a trusted CA file via `sslrootcert` if needed. Keep TLS verification on. |
| `LEDGER_SCHEMA` | Database namespace used by migrations, the API and the worker. The default is `ledger`. |
| `GEMINI_API_KEY`, `MODEL_NAME` | Gemini access and a tool-capable model available to your project, such as `gemini-2.5-flash`. Set `MODEL_FALLBACK` only if you have a second authorized model. |
| `OUTBOUND_EMAIL_ENABLED` | Keep `false` while exploring. Reminders are recorded as simulated. Mailbox reading has its own OAuth configuration. |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` | Optional project key pair and regional endpoint for tracing. Leave blank to use local run history only. |
| `LEDGER_API_USER`, `LEDGER_API_PASSWORD` | Optional reviewer authentication for a local workspace. Remote access requires a password, HTTPS and a same-origin frontend. |

Keep the schema outside any exposed Supabase Data API schemas. The worker holds a session-scoped PostgreSQL advisory lock, so use a direct connection or a session pooler. Restart the API and worker after changing their environment.

### 2. Load invoice data

Store private input files outside the repository. Provide a directory path, not a ZIP filename. For a standard workspace, run these commands from `backend/`:

```sh
uv run alembic upgrade head
uv run python -m ledger.cli import "/absolute/path/to/input-directory"
```

The loader reads `invoices.csv` and `playbook.json`. Use this CSV header and an example row to try the importer:

```csv
customer,contact_name,contact_email,invoice_no,invoice_date,due_date,amount_inr
Example Supplies,River,accounts@example.invalid,INV-1001,2025-01-01,2025-01-31,12500.00
```

Use unique invoice numbers, ISO-formatted dates, and positive rupee amounts. The playbook defines reminder subjects and bodies for days 0, 3, and 7. The importer rejects conflicting records and preserves existing collection state.

Save the following as `playbook.json`:

```json
{
  "steps": [
    {"step": 1, "day": 0, "name": "Reminder", "subject": "Invoice {invoice_no}", "body": "Hello {contact_name}, please confirm the payment date for INR {amount_inr}, due {due_date}."},
    {"step": 2, "day": 3, "name": "Follow-up", "subject": "Follow-up on {invoice_no}", "body": "Please share the status of invoice {invoice_no}."},
    {"step": 3, "day": 7, "name": "Final notice", "subject": "Final reminder for {invoice_no}", "body": "Please contact us about the outstanding balance of INR {amount_inr}."}
  ]
}
```

The [input reader](backend/ledger/dataset.py) defines all required fields.

To use the example invoice in the scenario workspace, add the following entry to `sample_replies.md`. Edit the suggested reply in Settings before submitting it, if needed.

    1. **INV-1001**
    > We received fewer units than the invoice lists. Can you check the quantity?

### 3. Start the services

Run each service in a separate terminal. The API serves the workspace; the worker checks the mailbox and processes due jobs. The Live mode indicator confirms the API connection. Verify the delivery setting separately.

**API** from `backend/`:

```sh
uv run uvicorn ledger.api:app --host 127.0.0.1 --port 8002
```

**Worker** from `backend/`:

```sh
uv run python -m ledger.cli worker
```

**Frontend** from `frontend/`:

```sh
npm ci
```

Create `frontend/.env.local` with these lines, or add them to your existing local configuration:

```dotenv
VITE_DATA_MODE=live
VITE_API_BASE_URL=/api
LEDGER_DEV_PROXY=http://127.0.0.1:8002
```

```sh
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open [Ledger](http://127.0.0.1:5173) and verify [API health](http://127.0.0.1:8002/api/health). Configure the collection clock in **Settings** and start processing. In **All invoices**, open an overdue invoice and activate its collection cycle. Importing invoices does not schedule reminders; the worker must remain active even when the browser is closed.

## Connect Gmail

Use two dedicated inboxes under your control: one to send reminders and receive replies, and another to act as the customer. Do not use a personal inbox; Gmail authorization grants read and send access.

1. Enable the Gmail API in Google Cloud. Create a Desktop OAuth client. If the consent app is in testing, add both accounts as test users.
2. Save the downloaded client JSON at `.ledger-private/client_secret.json` in the repository root. The token paths in `backend/.env` are relative to the backend directory.
3. Set `GMAIL_AGENT_ACCOUNT` and `GMAIL_CUSTOMER_ACCOUNT` to distinct authorized accounts. Set `ALLOWED_TEST_RECIPIENTS` to the customer test address alone.
4. From `backend/` run the commands below one at a time. Open each consent URL in your browser and choose the corresponding account. The OAuth listener uses localhost on port 8086.

```sh
uv run python -m ledger.cli authorize agent
uv run python -m ledger.cli authorize customer
```

For manual replies, authorize the agent mailbox and reply from the customer inbox. To use the built-in reply control, authorize the customer account as well. Ledger verifies the mailbox identity before saving its token.

To enable live reminder delivery, set `OUTBOUND_EMAIL_ENABLED=true` in the intended workspace and restart the API and worker. Verify **Settings / Mailbox integration** and **Safety controls**, then activate an invoice for the authorized recipient. Reply in the corresponding Gmail thread. Gmail may accept a message that is later delivered to Spam; verify the recipient's mailbox before retrying. When testing is complete, pause processing, restore `OUTBOUND_EMAIL_ENABLED=false`, and restart both services.

## Try an isolated scenario

To test a complete reply cycle without affecting the main register, use a fresh schema. Set the following values in the backend environment **before** applying migrations, and use the same environment for the API and worker. Stop the standard services first if their ports will be reused.

```dotenv
LEDGER_SCHEMA=ledger_demo_walkthrough
DEMO_DIRECTORY=/absolute/path/to/input-directory
OUTBOUND_EMAIL_ENABLED=false
```

Place `invoices.csv`, `playbook.json`, and `sample_replies.md` in that directory. Configure the agent, customer, and authorized recipient addresses as described above. The backend reads this directory; keep it outside the public frontend. A Gemini key is required, including for local replies.

1. Run `uv run alembic upgrade head` to create the fresh schema. Skip the standard invoice import, then start the API, worker, and live frontend as described above.
2. In **Settings / Scenarios**, select a reply and review the included invoices. Configure the collection clock and select **Start scenario**. The workspace imports only the relevant records.
3. After the initial reminder appears, edit the reply or compose a new one. Select **Submit local reply** to process it without Gmail. Gemini and the same policy checks are still used.
4. Review **Activity / Agent runs** and the resulting invoice status or review case. Leave the scenario running to observe a scheduled deadline. The accelerated clock applies to business dates and job deadlines; delivery receipts and worker leases use real time.
5. Pause processing before resetting. Reset affects only the isolated workspace; messages already delivered remain in Gmail.

For a Gmail-based scenario, configure both OAuth accounts and enable delivery in a separate `ledger_demo_` schema. Verify the reminder and customer reply in the interface. Scheduled follow-ups may be sent until the scenario is paused or collection policy stops them. Do not reset a standard workspace schema.

## Architecture

### System design

![Ledger system design showing the dashboard, FastAPI, PostgreSQL, the background worker and Gmail](docs/diagrams/01-Ledger-system.png)

[View full size](docs/diagrams/01-Ledger-system.png) | [Download Excalidraw source](docs/diagrams/01-Ledger-system.excalidraw)

The dashboard uses FastAPI to retrieve invoices and record reviewer decisions. The background worker checks for due reminders, reads Gmail replies, and commits results to PostgreSQL independently of the dashboard.

### AI agent

![Gemini investigation loop with scoped tools, structured decisions and policy checks](docs/diagrams/02-Ledger-agent.png)

[View full size](docs/diagrams/02-Ledger-agent.png) | [Download Excalidraw source](docs/diagrams/02-Ledger-agent.excalidraw)

The [agent](backend/ledger/agent.py) runs once per inbound job attempt. The intake service first resolves the sender, thread, and authorized invoice set, rejecting conflicting account evidence. The model receives the authored reply, local calendar, payment policy, linked invoice snapshots, existing commitments, and open reviews.

Gemini can return a decision immediately or request additional information. A LangChain agent loop supplies tool results to subsequent model calls, with call limits bounding each investigation. The resulting `Decision` contains validated proposals with invoice IDs, quoted evidence, rationale, and applicable financial fields. Separate proposals allow a single reply to report a transfer and raise a dispute.

| Read-only tool | What it provides |
| --- | --- |
| `inspect_invoice` | Current balance, financial status, open review and payment commitments for one authorized invoice. Reuses a complete snapshot when possible. |
| `inspect_thread` | Recent authored messages for the invoice. Defaults to the current Gmail thread and can expand to known threads for the same invoice. |
| `inspect_activity` | Recent invoice events, including earlier collection actions and state changes. |

Each tool verifies the authorized scope before retrieval. The thread tool returns up to four messages; the activity tool returns up to six events. The model cannot send Gmail, edit recipients, access arbitrary SQL, or mutate balances. Email and message history are treated as untrusted evidence. Before committing changes, the [policy layer](backend/ledger/policy.py) validates quotations, invoice ownership, record versions, dates, amounts, and permitted state transitions.

### Memory

Ledger reconstructs context from PostgreSQL for each reply and retains the agent conversation in memory only for the duration of that investigation.

- **Conversation history** connects Gmail messages to invoice records through a many-to-many association. A single email can address multiple invoices.
- **Business state** includes outstanding balances, promises, review cases, communication holds and scheduled jobs. This is the authoritative record across restarts.
- **Decision history** records what changed, when, why and who acted. Agent attempts have their own execution record. Retries remain tied to the original customer message. Version and lease checks protect the transaction.

Context scope and history are bounded. Reconstructing a decision does not require a vector database, persistent chat transcript, or prior model reasoning.

### Database schema

![PostgreSQL schema showing invoice, message, scheduling, review and audit relationships](docs/diagrams/03-Ledger-database.png)

[View full size](docs/diagrams/03-Ledger-database.png) | [Download Excalidraw source](docs/diagrams/03-Ledger-database.excalidraw)

Each customer may have multiple invoices. The association table links each message to the invoices it concerns. To review a dispute, open the invoice, inspect its linked message, and view the associated review case. Run and activity records document how Ledger reached its decision.

### Validation and guardrails

![How Ledger validates a Gmail reply, limits agent access and routes disputes to a reviewer](docs/diagrams/04-Ledger-guardrails.png)

[View full size](docs/diagrams/04-Ledger-guardrails.png) | [Download Excalidraw source](docs/diagrams/04-Ledger-guardrails.excalidraw)

When a customer disputes a charge, Ledger verifies which invoices the reply may affect, validates the quoted evidence, and checks the invoice version before pausing reminders. If Ledger cannot match a message to a customer, it records the reply for review and leaves invoices unchanged.

The [intake service](backend/ledger/intake.py) establishes invoice scope. The [agent](backend/ledger/agent.py) uses read-only tools. The [policy checks](backend/ledger/policy.py) run inside the [worker transaction](backend/ledger/worker.py).

### Collection policy

| Situation | Automatic outcome | Human decision |
| --- | --- | --- |
| Customer makes a firm payment commitment | Pause reminders and schedule each supported installment. | Review overdue commitments if payment is unverified. |
| Customer reports a transfer | Hold reminders and retain the claim, date, reference and available amount. | Reconcile the claim. Only a verified full balance can settle the invoice. |
| Customer disputes the invoice | Open a case and retain the evidence. | Resolve the dispute or close the invoice with a note. |
| Customer requests a different contact or asks to stop | Hold communication and preserve the authorized recipient. | Verify the change before any further contact. |
| Reply provides an update without a financial action | Record the reply and continue the applicable schedule. | Inspect the conversation if follow-up is needed. |
| No reply arrives | Escalate after the collection sequence and grace period. | Resume collection or close with a note. |

A payment claim alone does not record a receipt. Partial, disputed, or unallocated payments require reconciliation. Version checks prevent outdated review actions from being applied.

### Backend and reliability

[FastAPI](backend/ledger/api.py) exposes invoices, conversations, cases, activity, settings and operational status. SQLAlchemy manages transactions, Alembic handles migrations and PostgreSQL stores the job queue alongside business data.

The [worker](backend/ledger/worker.py) uses a schema-specific advisory lock. Due jobs use expiring leases and locked rows, and a new collection cycle invalidates earlier jobs. Before sending, the worker verifies current state, prioritizes replies, and protects the scope of in-flight investigations. Gmail and Gemini calls run outside financial write transactions.

[Mailbox synchronization](backend/ledger/gmail.py) uses Gmail history cursors, sender authentication, thread references, and provider message IDs. If Gmail reports an expired cursor, Ledger can recover through a bounded search. Replies in Spam must pass authentication and reference the authorized reminder in its original thread. Before retrying an uncertain send, Ledger reconciles it using the provider message ID.

### Frontend

The [React and TypeScript frontend](frontend/src) uses React Router for navigation, TanStack Query for server data, React Hook Form and Zod for input validation, and Radix components for accessible dialogs and controls. At startup, the data adapter selects either the browser preview or HTTP API.

Invoice detail pages show conversations, payment commitments, and history. The review panel presents the source message alongside the proposed interpretation. Available actions are supplied by the server, and affected records refresh after a decision. **Activity** lists business events; **Agent runs** shows the processing steps for a reply.

### Observability and privacy

The worker records run attempts, model and tool usage, policy outcomes, and timestamps in PostgreSQL. Langfuse can receive a corresponding trace with nested observations. Tool identifiers are hashed, and trace content is limited to operational fields. Gemini receives the authorized reply context required to analyze a case. Model calls may incur provider charges even when email delivery is disabled.

Keep backend credentials, OAuth files, token caches, and private source files outside version control. Do not place secrets in `VITE_` variables. Keep loopback services private. Hosted deployments require HTTPS, authenticated access, a trusted proxy, and appropriate reviewer authorization.

## Development

Run backend checks from `backend/`. Set `LEDGER_TEST_DATABASE_URL` to a disposable loopback PostgreSQL database for database-backed tests. Keep email delivery disabled.

```sh
uv run ruff check .
uv run ruff format --check .
uv run ty check ledger
uv run python -m pytest
```

Run frontend checks from `frontend/`:

```sh
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

## Evaluation

Gemini 3.8 Flash passed the 41-case original suite **41/41 in each of three independent runs** and the additional 15-case challenge suite **15/15**. See the [evaluation method](docs/evaluation.md) and [additional examples with expected labels](backend/benchmarks/challenge.json).

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Only example records appear | Check `frontend/.env.local`, restart Vite and confirm the proxy target answers `GET /api/health`. |
| Reminders stay queued | Check the worker heartbeat, processing status, mailbox sync, recipient authorization and any case or contact hold. |
| Mail was accepted but is missing | Check both Gmail threads and Spam. Reconcile the send in Activity before retrying. |
| The model did not finish | Check the worker, Gemini key and configured model access. Inspect the failed attempt before resuming. |
| Supabase refuses connections | Verify the session pooler, network access, TLS trust and available session capacity. Run one worker per schema. |
| A trace link is missing | Confirm the Langfuse project keys and regional endpoint. Older runs can lack a trace. |

[Backend architecture](docs/backend-architecture.md) | [HTTP API](docs/frontend-api-contract.md) | [Interface](docs/ui-design.md)
