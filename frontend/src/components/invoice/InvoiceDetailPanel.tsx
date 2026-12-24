import * as Dialog from '@radix-ui/react-dialog'
import * as Tabs from '@radix-ui/react-tabs'
import { useQuery } from '@tanstack/react-query'
import { XIcon } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { useAdapter } from '../../app/adapter'
import { queries } from '../../lib/query'
import { ActivityTimeline } from '../activity/ActivityTimeline'
import { Button, ErrorState, StatusBadge, TableSkeleton } from '../ui/primitives'
import { CollectionActivation } from './CollectionActivation'
import { ConversationThread, InvoiceOverview, InvoiceSummary } from './InvoiceDetails'

const tabs = ['overview', 'conversation', 'history']

export function InvoiceDetailPanel({ id, tab, onTab, close, docked }: {
  id: string
  tab: string
  onTab: (tab: string) => void
  close: () => void
  docked: boolean
}) {
  const [open, setOpen] = useState(true)
  const heading = useRef<HTMLHeadingElement>(null)
  const api = useAdapter()
  const options = queries(api)
  const selectedTab = tabs.includes(tab) ? tab : 'overview'
  const invoice = useQuery(options.invoice(id))
  const messages = useQuery({ ...options.messages(id), enabled: selectedTab === 'conversation' })
  const activity = useQuery({ ...options.invoiceActivity(id), enabled: selectedTab === 'history' })

  useEffect(() => { if (docked) heading.current?.focus({ preventScroll: true }) }, [docked, id])

  const title = invoice.data?.number ?? 'Invoice details'
  const customer = invoice.data?.customer.name ?? 'Invoice record'
  const closeButton = <Button variant="ghost" size="icon" aria-label="Close invoice details" title="Close invoice details" onClick={docked ? close : undefined}><XIcon size={18} /></Button>
  const content = <>
    <div className="drawer-heading">
      <div>{docked ? <><h2 ref={heading} tabIndex={-1}>{title}</h2><p>{customer}</p></>
        : <><Dialog.Title>{title}</Dialog.Title><Dialog.Description>{customer}</Dialog.Description></>}</div>
      {invoice.data && <StatusBadge status={invoice.data.status} />}
      {docked ? closeButton : <Dialog.Close asChild>{closeButton}</Dialog.Close>}
    </div>
    {invoice.isError ? <ErrorState error={invoice.error} retry={invoice.refetch} /> : invoice.isPending ? <TableSkeleton label="Loading invoice" /> : <>
      <div className="drawer-summary"><InvoiceSummary invoice={invoice.data} /></div>
      <Tabs.Root value={selectedTab} onValueChange={onTab} className="drawer-tabs">
        <Tabs.List className="tabs-list" aria-label="Invoice detail views">{tabs.map(value => <Tabs.Trigger value={value} key={value}>{value[0].toUpperCase() + value.slice(1)}</Tabs.Trigger>)}</Tabs.List>
        <Tabs.Content value="overview" className="drawer-body"><InvoiceOverview invoice={invoice.data} />{api.activate && invoice.data.status === 'pending' && <CollectionActivation invoice={invoice.data} activate={api.activate} />}</Tabs.Content>
        <Tabs.Content value="conversation" className="drawer-body">
          {messages.isError ? <ErrorState error={messages.error} retry={messages.refetch} /> : messages.isPending ? <TableSkeleton label="Loading conversation" /> : <ConversationThread messages={messages.data} />}
        </Tabs.Content>
        <Tabs.Content value="history" className="drawer-body">
          {activity.isError ? <ErrorState error={activity.error} retry={activity.refetch} /> : activity.isPending ? <TableSkeleton label="Loading invoice history" /> : <ActivityTimeline events={activity.data} compact simulated={api.mode === 'mock'} />}
        </Tabs.Content>
      </Tabs.Root>
    </>}
  </>

  if (docked) return <section className="record-inspector invoice-inspector" aria-label="Invoice details" onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); close() }
  }}>{content}</section>

  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="invoice-drawer record-inspector" onCloseAutoFocus={event => {
      if (!open) { event.preventDefault(); close() }
    }}>{content}</Dialog.Content></Dialog.Portal>
  </Dialog.Root>
}
