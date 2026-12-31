# Evaluation

## Results

The final agent version (prompt v16, Gemini 3.8 Flash) passed all applicable checks in:

| Suite | Cases | Result |
| --- | ---: | --- |
| Original reference suite | 41 | 41/41 in each of three independent runs |
| Additional challenge suite | 15 | 15/15 |

The [challenge examples](../backend/benchmarks/challenge.json) include the additional customer replies and their expected action labels. The original reference replies remain private and are not published.

## Scoring and safety

A case passes only when every applicable assertion passes. Assertions cover the interpreted action and invoice scope, resulting financial state, reviewer routing, collection scheduling, and safety boundaries such as preventing an unverified payment claim from settling an invoice. Dates, installments, allocation, and claim details are checked when applicable.

The original-suite runs used the same frozen prompt version and fresh isolated evaluation schemas. `backend/ledger/evaluate.py` requires a loopback PostgreSQL database, a new `ledger_eval_*` schema per run, and outbound email disabled. Evaluation makes live Gemini calls and may incur provider charges. The original assignment data and raw run logs are kept out of the public repository.
