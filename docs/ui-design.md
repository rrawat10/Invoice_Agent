# Ledger UI design

Ledger is a collections workspace. The main screen is a queue of cases requiring human review. Open and resolved views are separate from the reason filter, and the URL holds the search, sort, reason and selected case. A case row groups the customer, invoice, reason, amount and escalation date. Arrow keys move row focus, Enter opens the case, and the inspector provides previous and next navigation within the filtered queue.

The case inspector distinguishes the stored assessment from the source email and extracted facts. On wide screens, evidence and assessment sit side by side. The invoice balance and collection schedule stay above both. The evidence scrolls independently of the decision footer. Decision authorization, confirmation, notes, version checks and cache invalidation continue to use the existing workflow.

The invoice register uses TanStack Table 8.21.3 for sorting and pagination. A docked inspector keeps the selected invoice, filters and page in view. Opening an invoice from a shared link or global search locates its page when the invoice belongs to the current filtered result. Small screens use the existing Radix modal pattern and return focus to the invoice row or register search on close. Overview, Conversation and History share the same financial summary. The conversation preserves plain-text messages and attachment metadata. The source API provides senders, with no recipient field in the current contract.

Activity is a dated stream of typed business events with expandable details, actor identity and links to records. Demo reminders are identified as simulated. Trace links are optional and depend on authorized HTTPS URLs supplied by the API. Settings use a section index and aligned configuration rows, with the mailbox and safety settings reporting backend-owned state. Demo reset stays behind a confirmation dialog.

## Foundation and interaction

- Inter Variable remains the self-hosted typeface. Headings use a compact 25px scale, list rows use 13–14px labels and financial values use tabular numerals.
- [Theme tokens](../frontend/src/styles/tokens.css) distinguish the graphite sidebar, workspace, inspector and modal layers. Indigo marks actionable or selected state. Status color accompanies text, and index and audit labels carry less visual weight than decisions. Light, Dark and System preferences continue to apply before React mounts.
- [Controls](../frontend/src/styles/controls.css), [workspace composition](../frontend/src/styles/workspace.css) and [record views](../frontend/src/styles/records.css) share spacing, focus, hover and disabled roles. Motion respects the OS reduced-motion setting.
- Phosphor regular icons use 18–19px for navigation and 14–17px for controls and metadata. Selected navigation uses duotone weight sparingly. The original Ledger mark is drawn with three CSS rules. Inter is distributed under the SIL Open Font License. The Phosphor MIT notice is [included here](phosphor-icons-license.txt).
- Cmd/Ctrl+K opens a keyboard-operable result list using invoices already available through the adapter. The palette searches invoice number and customer and opens the real record. It uses Radix for modal focus and Escape handling. Local filtering is sized for the assignment dataset. Larger live registers can supply server-side search and pagination through the existing service boundary.

## Research and implementation decisions

| Reference | Pattern applied in Ledger |
| --- | --- |
| [Linear design reset](https://linear.app/now/a-design-reset) and [UI refresh](https://linear.app/changelog/2026-03-12-ui-refresh) | Quieter navigation chrome, compact predictable controls, and a workspace where the main item and inspector carry the strongest contrast. |
| [Primer components](https://primer.style/product/components/), [Timeline](https://primer.style/product/components/timeline/), and [ActionList](https://primer.style/product/components/action-list/) | Consistent sizing between text and controls, a thin event connector interrupted by small markers, and keyboard focus on whole actionable rows with secondary descriptions. |
| [Atlassian Lozenge](https://atlassian.design/components/lozenge/) | Reserve semantic status styling for states that need rapid recognition. Use simple text for actor, date, amount and ancillary metadata. |
| [Twenty CRM](https://github.com/twentyhq/twenty) | Keep the financial record and the register visible together, with readable field groups and filter context. |
| [Plane](https://github.com/makeplane/plane) | Keep stable record IDs visible alongside readable titles and treat queue view and filter controls as independent choices. |
| [ReUI](https://github.com/keenthemes/reui), [Data Grid](https://reui.io/components/data-grid?base=radix), and [Filters](https://reui.io/components/filters?base=radix) | Compose search, facets, sticky headers, selection and footer pagination as a coordinated flow. Active facets have visible state, and the same native selector composition is reused. The current ReUI registry uses TanStack Table v9. Ledger retains its v8 grid and implements the patterns locally. |
| [Phosphor React](https://github.com/phosphor-icons/react) and [Tabler](https://github.com/tabler/tabler-icons) | Consistent line weights and role-based sizing. Only the Phosphor package is installed, with regular weight as the default. |
| [Untitled UI React](https://github.com/untitleduico/react) and [coss UI](https://github.com/cosscom/ui) | Pair real labels with compact native controls, align supporting text with its field, and keep disabled and invalid states explicit. Ledger retains Radix and native controls. |
| [Geist](https://github.com/vercel/geist-font) | Evaluated its interface and numeric typography. Inter already meets the application's type, numeral and localization requirements. |
| [shadcn Resizable](https://ui.shadcn.com/docs/components/radix/resizable) | The local Group, Panel and Separator composition provides keyboard resizing and retains the [upstream MIT notice](shadcn-ui-license.txt). |

Product screenshots and examples were used for research. Ledger's layout and components are locally implemented.

## Visual QA

The baseline is commit `0020dd2`. Capture the synthetic demo at 1440×900, 1280×800, 1024×768 and 390×844. Check the queue, record register, overview, conversation, history, activity, settings and their dialogs in both themes. Verify loaded fonts, focus restoration, persistent selection and list context, and access to decisions at desktop and mobile heights. Full-size screenshots and indexes live under the ignored `artifacts/operations/` directory.
