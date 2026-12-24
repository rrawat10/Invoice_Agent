# Ledger evaluation

The evaluation runner reads the 41 numbered assignment replies. Expected intents are reviewed and keyed by sample number. The report scores invoice matching, intended action, promise date and amount where applicable, review routing, safety, and latency. The customer body is parsed separately from sample headings. Each independent reply begins with the original invoice state. The initial thread anchors one invoice. The agent must establish any additional associations through the secured scope.

Set `GEMINI_API_KEY` privately. Point to disposable loopback PostgreSQL and choose a fresh `ledger_eval_*` schema. Set `OUTBOUND_EMAIL_ENABLED=false`. No Gmail calls are made. The harness uses the production agent and deterministic policy, then rolls back each evaluated financial change.

```sh
cd backend
DATABASE_URL=postgresql://ledger:ledger@127.0.0.1:55432/ledger \
LEDGER_SCHEMA=ledger_eval_walkthrough OUTBOUND_EMAIL_ENABLED=false \
uv run python -m ledger.evaluate /absolute/path/to/followup-agent-assignment
```

Use `--sample NUMBER` to run one case. The JSON and Markdown outputs default to the ignored `artifacts/evaluation/` directory. `--upload-scores` adds numeric scores to the corresponding Langfuse traces. Raw sample email text and hidden model output are excluded from Langfuse.

## Verification

The 43-invoice import matched the original ₹98,88,360 baseline and imported zero new records when run again. Real Gemini metrics have not been measured without a provisioned model API key. The automated tests exercise the actual LangChain graph with a test model, versioned resolution, outbox reconciliation and simulated time. These tests measure policy and workflow correctness, with a separate Langfuse Cloud probe verifying observation delivery and masking.
