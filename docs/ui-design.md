# Ledger UI design

Ledger puts the operations queue and the selected invoice in one resizable workspace. The heading pairs the open count with the balance under review. In the split view, the queue emphasizes the invoice, customer, outstanding balance and reason. Closing the detail pane brings back the full table when space permits. The inspector keeps the balance, review rationale and source email visible in order. Extracted facts follow the source. The decision footer stays in view while the evidence scrolls.

The invoice register aligns original and outstanding amounts, uses Indian digit grouping, and keeps the headings and pagination accessible beside the desktop scroll area. The mobile register puts the original amount under the balance and the customer under the invoice number. The drawer keeps the same balance summary across Overview, Conversation and History. Conversation rows use directional icons, plain-text bodies and a quiet source reference. Activity uses a date-grouped audit timeline with semantic event markers and disclosure controls. Settings group mailbox state, playbook timing, and local scenarios.

## Typography and appearance

Inter Variable is self-hosted through Fontsource. Page titles are 28px at 600 weight, section titles 17px at 600, and table headers and body text are 12px and 13px. Financial values, invoice metrics, dates and pagination use tabular figures. Status labels pair modest tints with text and dots.

[Theme tokens](../frontend/src/styles/tokens.css) define the canvas, navigation, surfaces, foregrounds, borders, focus ring and status colors. Tailwind role aliases reference those tokens. Light mode uses a cool off-white canvas with white work surfaces. Dark mode uses graphite surfaces, a lighter elevated layer and periwinkle controls with dark text. The header appearance selector stores Light, Dark or System independently of the demo data. A small head script initializes the scheme before React mounts. System mode follows changes to the browser color preference. Radix portals, Sonner notifications and native inputs follow the active scheme.

Keyboard focus remains visible in both themes. On smaller screens the navigation becomes a rail and then a dialog. The case view uses the available height with a separate scroll area. Disclosure and drawer transitions respect reduced motion.

## Component references

- The application uses the sidebar and filter hierarchy described by Shadcn Admin and shadcn blocks. [Shadcn Admin](https://github.com/satnaing/shadcn-admin) · [Blocks](https://ui.shadcn.com/blocks)
- The review layout adapts the official shadcn registry component for `react-resizable-panels` v4 under its [MIT notice](shadcn-ui-license.txt). [Resizable](https://ui.shadcn.com/docs/components/radix/resizable)
- The mail example informed the queue-and-evidence relationship. Faktura informed the separation of financial amounts and status. The activity list uses native expandable details with a connector inspired by Shadcn Timeline. [Mail example](https://github.com/shadcn-ui/ui/discussions/2398) · [Faktura](https://github.com/productdevbook/faktura) · [Shadcn Timeline](https://github.com/timDeHof/shadcn-timeline)

Inter is distributed under the SIL Open Font License and Lucide under ISC. Refer to distributed dependencies for their notices.

## Visual QA

Use the synthetic demo for screenshots. Compare the original screens from commit `13bd5b6` with the updated light and dark builds under `artifacts/refinement/`. Check the review, register, drawer, conversation, activity and settings at 1440×900, 1280×800, 1024×768 and 390×844. Verify font loading, document fit, the sticky case actions, theme persistence, and the system override. Screenshot artifacts are ignored by Git.
