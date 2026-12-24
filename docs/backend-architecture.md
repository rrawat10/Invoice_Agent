# Ledger backend

```mermaid
flowchart LR
    UI[Ledger frontend] --> API[FastAPI]
    API --> PG[(PostgreSQL)]
    Worker[Python worker] --> PG
    Worker --> Gmail[Gmail API]
    Worker --> Agent[LangChain and Gemini]
    Agent --> Tools[Scoped read tools]
    Tools --> PG
    Agent --> Policy[Validated decision]
    Policy --> PG
    Agent -. sanitized observations .-> LF[Langfuse Cloud]
```

## Boundaries

- FastAPI and the worker share a PostgreSQL schema and a bounded SQLAlchemy/psycopg pool. Alembic owns schema changes. The Supabase Session pooler supports IPv4 where direct Postgres does not. The work starts paused, uses its own schema and keeps financial tables off the Data API.
- The browser uses the existing TanStack Query HTTP adapter. The API checks reviewer authentication for remote use and checks the browser origin on write requests. The assignment walkthrough runs on loopback by default. One reviewer role is sufficient for this demo.
- The worker imports the original, deterministic reminder templates and uses authoritative invoice amounts. Starting one invoice creates a durable sequence. The next action comes from queued work. Real and accelerated timing use the same path. Timing changes apply to future activations. Promise deadlines remain calendar dates in Asia/Kolkata.
- The single LangChain agent uses Gemini and chooses between invoice, activity and scoped thread lookups. Short-lived agent state is enough because persisted jobs can re-run with fresh context. PostgreSQL records the conversation, payment promises, claims, review decisions and activity. Relational scope makes the lookup explicit and keeps unrelated data out of context.
- Inbound processing checks the configured test sender, Gmail’s receiving authentication result, existing reminder references and exact invoice numbers. A single test inbox can cover different customers. The `[Customer: …]` tag in reminder subjects can narrow the candidate set when consistent with invoice and thread evidence. Ambiguous or conflicting replies stay unmatched and emit an operational event.
- The agent reads the authored reply with bounded context. The policy verifies quotations, scoped invoice IDs and record versions, and checks amounts and dates against accounting and event time. Action proposals contain no general-purpose email or write tool. A timeout or invalid proposal retries with a bounded budget. A repeatedly failed linked reply goes to human review.
- Claimed payments pause collections. Full balance confirmation is a versioned human transaction. Unallocated and partial claims cannot be confirmed as full settlement. The reviewer can reject the claim and resume after reconciliation. Closing removes the balance from collections and creates no payment. Ledger displays one review case per invoice and preserves additional evidence when a dispute and payment claim overlap.
- A clear promise pauses reminders and can include several dated installments. An inferred amount must be a stated full balance or a definite remainder after explicit earlier installments for one invoice. A stop request suppresses the address, and a contact-change request creates a hold without changing the recipient. Contact verification and suppression removal require operator intervention outside the application.
- A reviewer who resumes collections starts a fresh cycle. Exhaustion without any linked reply opens a silence case. If a noncommittal reply was logged, the worker records that the sequence ended without classifying the customer as silent.

## Scheduling and Gmail

One worker per schema holds a PostgreSQL advisory lock and claims due jobs with a lease and `FOR UPDATE SKIP LOCKED`. A generation separates obsolete reminder and deadline jobs from the current cycle. Claiming and persisting are short transactions. Mail and model calls occur outside the locks. A pause blocks new send intents. A request already accepted for delivery may still complete.

The outbox commits a stable RFC Message-ID before contacting Gmail. Gmail acceptance, local dry-run and uncertain results have distinct records. On a lost response or interrupted worker, the next attempt searches Sent mail by the RFC ID. It never blindly sends a second copy. A result that remains uncertain after bounded checks is surfaced in Activity. Gmail acceptance means the provider accepted the request, not that the recipient opened it.

Gmail history cursors survive restarts. The first poll starts from the current mailbox position. A stale cursor falls back to a targeted test-sender search from the previous successful sync with a short overlap. The cursor advances after events have been persisted. Incoming Gmail IDs deduplicate repeated deliveries. Ledger stores normalized plain text and attachment metadata and never follows email links. Direct Gmail API calls are sufficient for two private accounts.

## Tracing and operations

Langfuse sees instrumented agent, tool, model and validation observations. Token usage is provider-reported when available. Instrumentation passes only selected operational values and masks textual input/output. Email bodies, Gmail credentials, payment references and prompts stay out of telemetry. PostgreSQL events remain the business audit. The worker records the connection/sync state, daily operational activity, and a heartbeat. `GET /api/health` shows queue and readiness information.

| Symptom | Check |
| --- | --- |
| Supabase connection fails | Use the Session pooler host and port in the dashboard, with a percent-encoded password and certificate validation. Check outbound TCP access. Run migrations from a network that can reach the pooler. |
| Gmail stays disconnected | Authorize the agent account with the desktop client and confirm the token path. The Google authorization account must match the configured email address. |
| OAuth token stops refreshing | Reauthorize that account. Google external apps in testing may issue short-lived refresh tokens. |
| A reminder does not send | Check worker state, mailbox sync, role-specific OAuth consent, outbound mode, the test-recipient allowlist, and the invoice's activation or communication hold. |
| A sent reminder is uncertain | Check Gmail Sent for the invoice and inspect Activity. Automatic retries reconcile the Message-ID. Begin another cycle only after checking the uncertain send. |
| Reply analysis fails | Set a valid Gemini credential and model. Check the worker, business activity and optional Langfuse trace. |
| A trace link is unavailable | Verify keys and the Langfuse Cloud region. A successfully committed business decision does not require a trace. |

## Tradeoffs and references

The design uses PostgreSQL rather than a separate queue, no external memory store, and no persistent agent checkpoint because every run is short and can be recreated from durable records. Browser tests use synthetic data. The assignment demonstration is a controlled two-mailbox workflow with no large-register pagination or multi-reviewer policy. A production rollout would require finer-grained identity and audit retention, reconciliation tooling, operational alerting, rotated service credentials, and long-lived worker hosting.

- Session pooling, TLS and short job transactions. [Supabase Postgres documentation](https://supabase.com/docs/guides/database/connecting-to-postgres) · [Supabase agent skills](https://github.com/supabase/agent-skills)
- Bounded tool calls and structured output. [LangChain agents](https://docs.langchain.com/oss/python/langchain/agents)
- History cursors, thread IDs and OAuth. [Gmail synchronization](https://developers.google.com/workspace/gmail/api/guides/sync) · [Gmail threads](https://developers.google.com/workspace/gmail/api/guides/threads)
- Manual allowlisted observations with SDK masking. [Langfuse instrumentation](https://langfuse.com/docs/observability/sdk/instrumentation) · [Official Langfuse skills](https://github.com/langfuse/skills)
