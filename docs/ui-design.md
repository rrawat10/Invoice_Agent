# Ledger UI design

Ledger opens on Needs attention, with open case exposure beside the case count. A review layout keeps the queue visible during inspection. The detail pane emphasizes the outstanding balance, the evidence and the available decision. On small screens the same case content takes the full workspace width, with a route back to the queue.

The invoice register uses separate, right-aligned original and outstanding amounts with Indian digit grouping. An explicit status distinguishes confirmed payment, a customer payment claim and administrative closure. The conversation tab preserves email line breaks and displays shared invoice references. Activity entries group by IST calendar day and expand for reasons, state changes and authorized run links. Settings separate the configured sequence, the mailbox state and simulated scenario controls.

Geist Variable, a neutral canvas and muted navy distinguish controls and selections. Semantic status colors always have text labels. Table filters, sort directions, record links and detail tabs have accessible names and keyboard controls. Source messages render as plain text. Irreversible case decisions require a confirmation dialog. Financial state changes appear after the adapter confirms them.

## Component references

- Official shadcn/ui and its blocks informed the use of a compact sidebar, table toolbars and restrained component spacing. Local Button, Dialog and Tabs compositions use the underlying open-source primitives. [Component library](https://ui.shadcn.com/) · [Blocks](https://ui.shadcn.com/blocks)
- The resizable queue adapts the official shadcn registry component for `react-resizable-panels` v4. The upstream [MIT notice](shadcn-ui-license.txt) applies to this component. [Resizable](https://ui.shadcn.com/docs/components/radix/resizable)
- Shadcn Admin informed the filter and data-table hierarchy. The mail discussion informed the relationship between the queue and the evidence pane. [Shadcn Admin](https://github.com/satnaing/shadcn-admin) · [Live demo](https://shadcn-admin.netlify.app/) · [Mail discussion](https://github.com/shadcn-ui/ui/discussions/2398)
- Faktura informed the distinction between transaction amounts and collection status. Shadcn Timeline informed the dated grouping and compact event markers. Ledger implements its own timeline with native expandable details. [Faktura](https://github.com/productdevbook/faktura) · [Shadcn Timeline](https://github.com/timDeHof/shadcn-timeline)

The layout, styles and fixtures are original. The frontend uses packaged dependencies under their respective licenses. Geist is distributed under the SIL Open Font License, and Lucide under ISC. Refer to each distributed dependency for its license and notices.

## Visual QA

Use the synthetic demo for captured images. Review the selected case at 1440×900 and 1280×800, plus the invoice register, conversation, activity and settings pages. At 390×844 verify the mobile menu, intentional table scrolling and standalone case view. Screenshots are local deliverables under `artifacts/screenshots/` and are ignored by Git.
