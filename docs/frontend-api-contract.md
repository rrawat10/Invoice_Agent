# Frontend API contract

FastAPI implements the routes below. The shared frontend shapes are in [domain.ts](../frontend/src/types/domain.ts) and [contracts.ts](../frontend/src/lib/api/contracts.ts). The backend validates mutation inputs with Pydantic.

## Conventions

Use JSON with camelCase fields, stable opaque string IDs and version numbers. Datetimes are ISO 8601 with a UTC offset. Calendar-only invoice and due dates are `YYYY-MM-DD`. The workspace displays dates and times in Asia/Kolkata. Send INR amounts in rupees with up to two decimal places. Use exact decimal or minor units for backend calculations. The frontend displays the API’s `daysOverdue`, balances and `nextAction`. List endpoints return JSON arrays.

| Method and route | Request | Successful response |
| --- | --- | --- |
| GET /api/invoices | — | `Invoice[]`, including customer and financial summary |
| GET /api/invoices/{id} | — | `Invoice`, including stages and payment promise |
| POST /api/invoices/{id}/activate | Current invoice version and selected test recipient when real sending is enabled | Invoice with scheduled actions |
| GET /api/invoices/{id}/messages | — | `EmailMessage[]` with shared message IDs and all associated invoice IDs |
| GET /api/invoices/{id}/activity | — | `ActivityEvent[]` scoped to the invoice |
| GET /api/cases | — | `ReviewCase[]`, open and resolved records |
| GET /api/cases/{id} | — | `ReviewCase`, including the evidence and caller’s allowed decisions |
| POST /api/cases/{id}/resolve | `ResolutionInput` | Updated `ReviewCase` |
| GET /api/health | — | Database readiness, worker heartbeat, mailbox status and queue information |
| GET /api/activity | — | `ActivityEvent[]` |
| GET /api/settings | — | `AgentSettings` |
| PATCH /api/settings | `SettingsPatch` | Updated `AgentSettings` |
| GET /api/agent/status | — | `AgentStatus` |
| POST /api/agent/start | — | Updated `AgentStatus` |
| POST /api/agent/pause | — | Updated `AgentStatus` |

## Processing and scenario routes

| Method and path | Response or effect |
| --- | --- |
| GET /api/operations | Operational snapshot, model selection, delivery issues and unmatched replies |
| GET /api/runs | Execution records with linked invoices, associated activity and available usage |
| GET /api/runs/{id}/verify | Sanitized remote trace summary. Missing local trace IDs return 404. A remote read failure returns 503. |
| GET /api/demo | Scenario selection, clock, active state and pending schedule |
| POST /api/demo/start | Start one scenario in an empty demo workspace. The requested delivery mode must match the server. |
| POST /api/demo/reply | Submit one customer response to the current scenario after its initial reminders. |
| POST /api/demo/{action} | Pause, resume or reset using the current scenario tag. Reset requires a paused workspace with no unresolved delivery. |

The scenario routes are mounted only for an isolated demo schema. The API checks the authorized recipient and the scenario identifier on the server.

## Models and decisions

- `Customer` includes `id`, `name`, `contactName` and `email`. `Invoice` includes the customer, original amount, outstanding balance, invoice date, due date, days overdue, status and version. It also carries the current stage, last contact, next action, scheduled steps and optional promise.
- `ReviewCase` includes its invoice ID, escalation reason, status, timestamps, rationale, extracted fields, optional source message, allowed decisions, optional resolution and version. A source message carries exact plain-text body and immutable source reference. For a no-response case, the source message can be null.
- `EmailMessage` contains the sender, optional recipient, direction, subject, plain-text body, timestamp, source reference, associated invoice IDs and attachment metadata. Strip or convert HTML to safe plain text upstream. Attachment metadata excludes file links and content.
- `PaymentPromise` includes the agreed amount, commitment deadline and one of `active`, `missed`, `fulfilled`, `cancelled`. `CollectionStage` contains the day offset, label, optional timestamp and one of `scheduled`, `sent`, `simulated`, `paused`, `cancelled`, `failed`. `ScheduledAction` carries the authoritative next label and timestamp.
- `ActivityEvent` includes a stable ID, event type, timestamp, actor (`agent`, `system` or `human`), description, optional reason, customer/invoice context and optional before/after invoice states. It can include an `AgentRun` with trigger, status, times, related IDs and an optional HTTPS Langfuse URL. Return trackable URLs only to authorized viewers. Keep model prompts, reasoning, credentials and raw traces out of business events.
- `AgentSettings` returns timing mode, seconds per collection day, grace days, playbook, derived schedule offsets, email delivery mode, authorized test recipients, a version and `canEdit`. `AgentStatus` returns processing state, Gmail connection status, last successful sync and authorized start/pause capabilities.

| Case reason | Resolution action | New invoice state |
| --- | --- | --- |
| `payment_claim` | `confirm_payment` | `paid`, balance is zero |
| `payment_claim` | `payment_not_received` | `chasing`, balance stays open |
| `dispute` | `resolve_dispute` | `chasing`, balance stays open |
| `dispute`, `missed_promise`, `no_response` | `close_invoice` | `closed`, removed from collection balance without recording a payment |
| `missed_promise`, `no_response` | `resume_collection` | `chasing`, balance stays open |

`ResolutionInput` contains `action`, `note` and the expected case `version`. Require a trimmed note for `close_invoice` and accept up to 1,000 characters for all decisions. Confirm payment records receipt of the full outstanding balance. The API withholds that action when evidence identifies a partial or unallocated claim. A communication hold blocks resumption. Enforce authorization and valid transitions server-side, including if the caller directly posts a decision the UI does not expose. Apply the invoice update, case resolution, reminder changes and activity writes in one transaction. Increment version and return a conflict for stale or repeated inputs.

`SettingsPatch` contains `version`, `timing` (`demo` or `real`), `secondsPerDay` (5–3,600 integer) and `graceDays` (1–30 integer). Schedule offsets are seconds from the start of chasing. Real timing uses 86,400 seconds per day. Return actual scheduled dates on invoices, independently of the playbook’s configured offsets.

Supported invoice statuses are `pending` (Pending), `chasing` (Chasing), `promised` (Promised), `disputed` (Disputed), `awaiting_payment` (Awaiting payment confirmation), `missed_promise` (Missed promise), `no_response` (No response), `paid` (Paid) and `closed` (Closed). The labels and semantic colors come from [the shared display mapping](../frontend/src/lib/formatting/index.ts).

## Errors and runtime behavior

Use `{ "detail": "Human-readable error" }` for actionable errors. Expected HTTP statuses include 401 for missing authentication, 403 for permissions, 404 for a missing record, 409 for a concurrent update, 422 for invalid input or transition, and 503 for unavailable service. Standard FastAPI validation arrays show a generic status error when field details are unavailable. On a resolution conflict, the frontend refetches the latest data and prompts the reviewer to inspect it.

The live workspace refreshes visible business data periodically and invalidates affected data after a successful mutation. It sends same-origin credentials only. Local API access is loopback-only. Authenticated deployments require a same-origin HTTPS frontend and reviewer controls. The API rejects cross-site browser writes. Mock mode shares the same interface and models and uses browser storage. Preview scenarios use local browser state. API-backed scenarios run in their dedicated database schema. The backend validates recipients, performs real email operations and owns financial state, scheduling, AI tool execution and observability.
