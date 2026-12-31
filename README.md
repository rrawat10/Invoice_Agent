# Ledger

**Invoice follow-up and collections review**

Ledger schedules overdue invoice reminders, reads customer replies in Gmail, and keeps a record of what happens next. Gemini investigates the reply. The backend checks the evidence and enforces the collection policy. A reviewer decides whether a payment has arrived, a dispute is resolved, or an invoice should be closed.

A customer might say they transferred part of a balance and intend to pay the rest later. Ledger pauses reminders and shows the reviewer the original message, the reported transfer, and the outstanding balance. The customer's statement alone cannot reduce the balance.

[Run locally](#run-locally) | [Connect Gmail](#connect-gmail) | [AI agent](#ai-agent) | [Memory](#memory) | [Architecture](#architecture) | [Troubleshooting](#troubleshooting)

## Explore the workspace

For a quick tour with example records, start the frontend from the repository root.

```sh
cd frontend
npm ci
npm run dev -- --host 127.0.0.1
```

Open the address printed by Vite. The default **Demo mode** keeps changes in browser storage. It works without a database, mailbox or model key.

| Workspace | What you can do |
| --- | --- |
| Overview | Check outstanding balances, upcoming commitments and collection activity. |
| Needs attention | Compare the customer's original message with the agent's assessment, then record a decision. |
| All invoices | Open an invoice to inspect its balance, follow-up schedule, conversation and history. |
| Activity | Follow reminders, inbound replies, changes of state and reviewer actions in order. |
| Agent runs | Inspect an attempt, its tools, proposed actions, validation result and trace when available. |
| Settings | Check processing, mailbox access, delivery permissions and the collection clock. |

## Run locally

Use **Python 3.12 to 3.14**, [uv](https://docs.astral.sh/uv/), **Node.js 24.15+ (24.x)**, npm and PostgreSQL. The commands use a local PostgreSQL database and a same-origin Vite proxy. The steps below name the working directory for each command.

### 1. Prepare PostgreSQL and the backend

If you already have a database, use its connection string. For a new local database, this optional Docker command matches the development defaults in [backend/.env.example](backend/.env.example).

```sh
docker run --name ledger-postgres -e POSTGRES_USER=ledger -e POSTGRES_PASSWORD=ledger -e POSTGRES_DB=ledger -p 127.0.0.1:5432:5432 -v ledger-data:/var/lib/postgresql/data -d postgres:17
```

The example password is for this loopback container only. Wait for PostgreSQL to accept connections.

```sh
cd backend
uv sync --locked
```

Copy `.env.example` to `.env` once. On Windows use `Copy-Item .env.example .env`. On macOS or Linux use `cp -n .env.example .env`. Keep configuration private and use the same settings for the API and worker.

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

Place the private input files outside the repository. Use a directory path rather than a ZIP filename. For an ordinary workspace, run these commands from `backend/`:

```sh
uv run alembic upgrade head
uv run python -m ledger.cli import "/absolute/path/to/input-directory"
```

The loader reads `invoices.csv` and `playbook.json`. Use this CSV header and an example row to try the importer:

```csv
customer,contact_name,contact_email,invoice_no,invoice_date,due_date,amount_inr
Example Supplies,River,accounts@example.invalid,INV-1001,2025-01-01,2025-01-31,12500.00
```

Use distinct invoice numbers, ISO calendar dates and positive rupee amounts. The playbook supplies reminder subjects and bodies for days 0, 3 and 7. The importer rejects conflicting records and preserves existing collection state.

Save this example as `playbook.json`:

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

To try the scenario workspace with the example invoice, put the following in `sample_replies.md`. You can replace the suggested reply in Settings before submitting it.

    1. **INV-1001**
    > We received fewer units than the invoice lists. Can you check the quantity?

### 3. Start the services

Use separate terminals. The API serves the workspace while the worker checks the mailbox and processes due jobs. The Live mode badge identifies the API connection. Check the delivery setting separately.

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

Open [Ledger](http://127.0.0.1:5173) and check [API health](http://127.0.0.1:8002/api/health). Configure the collection clock in **Settings** and start processing. In **All invoices**, open an overdue invoice and activate its collection cycle. Import alone does not schedule emails. The worker must stay running even when the browser is closed.

## Connect Gmail

Use two dedicated inboxes you control. One sends reminders and receives replies. The other acts as the customer. Avoid using a personal inbox because Gmail authorization grants read and send access.

1. Enable the Gmail API in Google Cloud. Create a Desktop OAuth client. If the consent app is in testing, add both accounts as test users.
2. Save the downloaded client JSON at `.ledger-private/client_secret.json` in the repository root. The token paths in `backend/.env` are relative to the backend directory.
3. Set `GMAIL_AGENT_ACCOUNT` and `GMAIL_CUSTOMER_ACCOUNT` to distinct authorized accounts. Set `ALLOWED_TEST_RECIPIENTS` to the customer test address alone.
4. From `backend/` run the commands below one at a time. Open each consent URL in your browser and choose the corresponding account. The OAuth listener uses localhost on port 8086.

```sh
uv run python -m ledger.cli authorize agent
uv run python -m ledger.cli authorize customer
```

For manual replies, authorize the agent mailbox and reply in the customer inbox yourself. Authorize the customer account for the built-in reply control. Ledger verifies the mailbox identity before saving the token.

To send real reminders, set `OUTBOUND_EMAIL_ENABLED=true` in the intended workspace, restart its API and worker, then check **Settings / Mailbox integration** and **Safety controls**. Activate an invoice for the authorized recipient. Reply in that Gmail thread. Gmail can accept a message that subsequently lands in Spam. Verify the receiving mailbox before retrying. Pause processing when finished, restore `OUTBOUND_EMAIL_ENABLED=false` and restart both processes.

## Try an isolated scenario

For a complete reply cycle without changing the main register, use a fresh schema. Set the following in the backend environment **before** applying migrations. Use the same environment in the API and worker terminals. Pause and stop the ordinary services first if you want to reuse their ports.

```dotenv
LEDGER_SCHEMA=ledger_demo_walkthrough
DEMO_DIRECTORY=/absolute/path/to/input-directory
OUTBOUND_EMAIL_ENABLED=false
```

Supply `invoices.csv`, `playbook.json` and `sample_replies.md` in that directory. Set the agent, customer and authorized recipient addresses as described above. The directory is read by the backend. Keep it outside the public frontend. Set the Gemini key even for local replies.

1. Run `uv run alembic upgrade head` for the fresh schema. Skip the ordinary invoice import. Launch the API, worker and live frontend as above.
2. In **Settings / Scenarios**, choose a reply and inspect the selected invoices. Set the collection clock and click **Start scenario**. The workspace imports only the relevant records.
3. After the initial reminder appears, edit the reply or write a new one. Choose **Submit local reply** to process it without Gmail. This still calls Gemini and uses the same policy and database.
4. Inspect **Activity / Agent runs** and the resulting invoice or human review. Leave the scenario running to see a scheduled deadline. The accelerated clock affects business dates and job deadlines. Delivery receipts and worker leases use real time.
5. Pause before resetting. Reset clears only that isolated workspace. Delivered messages stay in Gmail.

For an authorized Gmail scenario, configure both OAuth accounts and enable delivery in a separate `ledger_demo_` schema. Confirm the reminder and customer reply in the UI. Scheduled follow-ups may send until the scenario is paused or the policy stops them. Never reuse a normal workspace schema for reset.

## Architecture

### System design

![Ledger system design showing the dashboard, FastAPI, PostgreSQL, the background worker and Gmail](docs/diagrams/01-Ledger-system.png)

[View full size](docs/diagrams/01-Ledger-system.png) | [Download Excalidraw source](docs/diagrams/01-Ledger-system.excalidraw)

The dashboard uses FastAPI to read invoices and record reviewer decisions. The background worker checks for due reminders, reads Gmail replies and commits the results to PostgreSQL even when the dashboard is closed.

### AI agent

![Gemini investigation loop with scoped tools, structured decisions and policy checks](docs/diagrams/02-Ledger-agent.png)

[View full size](docs/diagrams/02-Ledger-agent.png) | [Download Excalidraw source](docs/diagrams/02-Ledger-agent.excalidraw)

The [agent](backend/ledger/agent.py) runs once for an inbound job attempt. The intake service resolves the sender, thread and authorized invoice set first. It rejects conflicting account evidence. The model sees the authored reply, local calendar, payment policy, linked invoice snapshots, existing commitments and open reviews.

Gemini can respond immediately or request more information. A LangChain agent loop feeds tool results into subsequent model calls. Call limits bound the investigation. The final `Decision` is a validated list of proposals with invoice IDs, quoted evidence, rationale and applicable financial fields. Separate proposals allow a customer to report a transfer and raise a dispute in one reply.

| Read-only tool | What it provides |
| --- | --- |
| `inspect_invoice` | Current balance, financial status, open review and payment commitments for one authorized invoice. Reuses a complete snapshot when possible. |
| `inspect_thread` | Recent authored messages for the invoice. Defaults to the current Gmail thread and can expand to known threads for the same invoice. |
| `inspect_activity` | Recent invoice events, including earlier collection actions and state changes. |

Each tool checks the authorized scope before retrieval. The thread tool returns up to four messages. The activity tool returns up to six events. The model has no Gmail send tool, recipient editor, arbitrary SQL access or balance mutation tool. Email and history are untrusted evidence. The [policy layer](backend/ledger/policy.py) checks quotations, invoice ownership, current versions, dates, amounts and allowed transitions before committing changes.

### Memory

Ledger reconstructs context from PostgreSQL for each reply. It keeps the current agent conversation in memory only for that investigation.

- **Conversation history** connects Gmail messages to invoice records through a many-to-many association. A single email can address multiple invoices.
- **Business state** includes outstanding balances, promises, review cases, communication holds and scheduled jobs. This is the authoritative record across restarts.
- **Decision history** records what changed, when, why and who acted. Agent attempts have their own execution record. Retries remain tied to the original customer message. Version and lease checks protect the transaction.

The context has a fixed scope and bounded history. No vector database, persistent chat transcript or previous model reasoning is needed to reconstruct the next decision.

### Database schema

![PostgreSQL schema showing invoice, message, scheduling, review and audit relationships](docs/diagrams/03-Ledger-database.png)

[View full size](docs/diagrams/03-Ledger-database.png) | [Download Excalidraw source](docs/diagrams/03-Ledger-database.excalidraw)

Each customer can have several invoices. The association table links a message to every invoice it covers. To follow a dispute, start at the invoice, find the linked message and open the review case. The run and activity records show how Ledger reached the decision.

### Validation and guardrails

![How Ledger validates a Gmail reply, limits agent access and routes disputes to a reviewer](docs/diagrams/04-Ledger-guardrails.png)

[View full size](docs/diagrams/04-Ledger-guardrails.png) | [Download Excalidraw source](docs/diagrams/04-Ledger-guardrails.excalidraw)

A customer replies, "I dispute this charge." Ledger verifies which invoices the reply can affect, checks the quoted evidence and confirms the invoice version before it pauses reminders. If the message cannot be matched to a customer, Ledger records the reply for review and leaves the invoices untouched.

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

A payment claim alone never records a receipt. Partial, disputed and unallocated payments require reconciliation. Review actions use record versions so a stale tab cannot apply an outdated choice.

### Backend and reliability

[FastAPI](backend/ledger/api.py) exposes invoices, conversations, cases, activity, settings and operational status. SQLAlchemy manages transactions, Alembic handles migrations and PostgreSQL stores the job queue alongside business data.

The [worker](backend/ledger/worker.py) owns a schema-specific advisory lock. Due jobs use expiring leases and locked rows. A new collection cycle invalidates old jobs. The worker checks current state before sending, prioritizes replies and protects the scope of an in-flight investigation. Gmail and Gemini calls run outside the financial write transaction.

[Mailbox synchronization](backend/ledger/gmail.py) uses Gmail history cursors, authenticated sender checks, thread references and provider message IDs. When Gmail reports an expired cursor, Ledger can recover from a bounded search. A reply in Spam must pass authentication and reference the authorized reminder in its original thread. An uncertain send is reconciled by its message identifier before another delivery is considered.

### Frontend

The [React and TypeScript frontend](frontend/src) uses React Router for navigation, TanStack Query for server data, React Hook Form and Zod for inputs, and Radix components for accessible dialogs and controls. The data adapter selects the browser preview or HTTP API at startup.

Open an invoice to inspect its conversation, promises and history. The review panel shows the source message alongside the proposed interpretation. The server supplies the available actions. After a decision the workspace refreshes the affected records. Activity lists business events, while **Agent runs** exposes the execution behind a reply.

### Observability and privacy

The worker records run attempts, model and tool usage, policy outcomes and timestamps in PostgreSQL. Langfuse can receive a matching trace with nested observations. Tool identifiers are hashed and trace content is restricted to operational fields. Gemini receives the authorized reply context required to reason about the case. Gemini calls can incur provider charges even when email delivery is disabled.

Keep backend credentials, OAuth files, token caches and private source files outside version control. Never put a secret in a `VITE_` variable. Keep the loopback services private. A hosted workspace needs HTTPS, authenticated access, a trusted proxy and appropriate authorization for each reviewer.

## Development

Run backend checks from `backend/`. Use a disposable loopback PostgreSQL database for database-backed tests via `LEDGER_TEST_DATABASE_URL`. Leave delivery disabled.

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

With Gemini 3.8 Flash and prompt v16, the 41-case original suite passed **41/41 in each of three independent runs**. The additional 15-case challenge suite passed **15/15**. See the [evaluation method](docs/evaluation.md) and [additional examples with expected labels](backend/benchmarks/challenge.json).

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
