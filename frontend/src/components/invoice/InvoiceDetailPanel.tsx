import * as Dialog from '@radix-ui/react-dialog'
import * as Tabs from '@radix-ui/react-tabs'
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useAdapter } from '../../app/adapter'
import { queries } from '../../lib/query'
import { ActivityTimeline } from '../activity/ActivityTimeline'
import { Button, ErrorState, StatusBadge, TableSkeleton } from '../ui/primitives'
import { ConversationThread, InvoiceOverview } from './InvoiceDetails'

const tabs = ['overview', 'conversation', 'history']

export function InvoiceDetailPanel({ id, tab, onTab, close }: { id: string; tab: string; onTab: (tab: string) => void; close: () => void }) {
  const api = useAdapter()
  const options = queries(api)
  const selectedTab = tabs.includes(tab) ? tab : 'overview'
  const invoice = useQuery(options.invoice(id))
  const messages = useQuery({ ...options.messages(id), enabled: selectedTab === 'conversation' })
  const activity = useQuery({ ...options.invoiceActivity(id), enabled: selectedTab === 'history' })
  return <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
    <Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="invoice-drawer" onCloseAutoFocus={event => {
      const original = [...document.querySelectorAll<HTMLButtonElement>('.invoice-table .row-link')].find(button => button.textContent === invoice.data?.number)
      if (original) { event.preventDefault(); original.focus() }
    }}>
      <div className="drawer-heading">
        <div><Dialog.Title>{invoice.data?.number ?? 'Invoice details'}</Dialog.Title><Dialog.Description>{invoice.data?.customer.name ?? 'Invoice record'}</Dialog.Description></div>
        {invoice.data && <StatusBadge status={invoice.data.status} />}
        <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close invoice details"><X size={19} /></Button></Dialog.Close>
      </div>
      {invoice.isError ? <ErrorState error={invoice.error} retry={invoice.refetch} /> : invoice.isPending ? <TableSkeleton label="Loading invoice" /> : <>
        <Tabs.Root value={selectedTab} onValueChange={onTab} className="drawer-tabs">
          <Tabs.List className="tabs-list" aria-label="Invoice detail views">{tabs.map(value => <Tabs.Trigger value={value} key={value}>{value[0].toUpperCase() + value.slice(1)}</Tabs.Trigger>)}</Tabs.List>
          <Tabs.Content value="overview" className="drawer-body"><InvoiceOverview invoice={invoice.data} /></Tabs.Content>
          <Tabs.Content value="conversation" className="drawer-body">
            {messages.isError ? <ErrorState error={messages.error} retry={messages.refetch} /> : messages.isPending ? <TableSkeleton label="Loading conversation" /> : <ConversationThread messages={messages.data} />}
          </Tabs.Content>
          <Tabs.Content value="history" className="drawer-body">
            {activity.isError ? <ErrorState error={activity.error} retry={activity.refetch} /> : activity.isPending ? <TableSkeleton label="Loading invoice history" /> : <ActivityTimeline events={activity.data} compact />}
          </Tabs.Content>
        </Tabs.Root>
      </>}
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>
}
