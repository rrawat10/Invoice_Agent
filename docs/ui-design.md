# Ledger UI design

Ledger is a collections workspace. The main screen is a queue of cases requiring human review. Open and resolved views are separate from the reason filter, and the URL holds the search, sort, reason and selected case. A case row groups the customer, invoice, reason, amount and escalation date. Arrow keys move row focus, Enter opens the case, and the inspector provides previous and next navigation within the filtered queue.

The case inspector distinguishes the stored assessment from the source email and extracted facts. On wide screens, evidence and assessment sit side by side. The invoice balance and collection schedule stay above both. The evidence scrolls independently of the decision footer. Decision authorization, confirmation, notes, version checks and cache invalidation continue to use the existing workflow.

The invoice register uses TanStack Table 8.21.3 for sorting and pagination. A docked inspector keeps the selected invoice, filters and page in view. Opening an invoice from a shared link or global search locates its page when the invoice belongs to the current filtered result. Small screens use the existing Radix modal pattern and return focus to the invoice row or register search on close. Overview, Conversation and History share the same financial summary. The conversation preserves plain-text messages and attachment metadata. The source API includes recipients when available.

Activity is a dated stream of typed business events with expandable details, actor identity and links to records. Demo reminders are identified as simulated. Trace links are optional and depend on authorized HTTPS URLs supplied by the API. Settings use a section index and aligned configuration rows, with the mailbox and safety settings reporting backend-owned state. Demo reset stays behind a confirmation dialog.

## Foundation and interaction

- Inter Variable remains the self-hosted typeface. Headings use a compact 25px scale, list rows use 13–14px labels and financial values use tabular numerals.
- [Theme tokens](../frontend/src/styles/tokens.css) distinguish the graphite sidebar, workspace, inspector and modal layers. Indigo marks actionable or selected state. Status color accompanies text, and index and audit labels carry less visual weight than decisions. Light, Dark and System preferences continue to apply before React mounts.
- [Controls](../frontend/src/styles/controls.css), [workspace composition](../frontend/src/styles/workspace.css) and [record views](../frontend/src/styles/records.css) share spacing, focus, hover and disabled roles. Motion respects the OS reduced-motion setting.
- Phosphor regular icons use 18–19px for navigation and 14–17px for controls and metadata. Selected navigation uses duotone weight sparingly. Inter is distributed under the SIL Open Font License. The Phosphor MIT notice is [included here](phosphor-icons-license.txt).
- Cmd/Ctrl+K opens a keyboard-operable result list using invoices already available through the adapter. The palette searches invoice number and customer and opens the real record. It uses Radix for modal focus and Escape handling. Local filtering is sized for the current invoice register. Larger live registers can supply server-side search and pagination through the existing service boundary.
