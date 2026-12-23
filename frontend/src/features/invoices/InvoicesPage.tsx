import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SlidersHorizontal } from 'lucide-react'
import { useAdapter } from '../../app/adapter'
import { useUrlState } from '../../app/use-url-state'
import { InvoiceDetailPanel } from '../../components/invoice/InvoiceDetailPanel'
import { PageHeader } from '../../components/layout/AppLayout'
import { InvoiceTable } from '../../components/tables/InvoiceTable'
import { Button, EmptyState, ErrorState, SearchField, TableSkeleton } from '../../components/ui/primitives'
import { invoiceStatuses, money } from '../../lib/formatting'
import { queries } from '../../lib/query'

export function InvoicesPage() {
  const api = useAdapter()
  const query = useQuery(queries(api).invoices)
  const { params, change } = useUrlState()
  const q = params.get('q') ?? ''
  const status = params.get('status') ?? ''
  const customer = params.get('customer') ?? ''
  const selected = params.get('invoice')
  const tab = params.get('tab') ?? 'overview'
  const filtersActive = q || status || customer
  const needle = q.trim().toLowerCase()
  const all = query.data
  const customers = useMemo(() => [...new Map(all?.map(invoice => [invoice.customer.id, invoice.customer])).values()].sort((a, b) => a.name.localeCompare(b.name)), [all])
  const filtered = useMemo(() => (all ?? []).filter(invoice =>
    (!needle || invoice.number.toLowerCase().includes(needle) || invoice.customer.name.toLowerCase().includes(needle))
    && (!status || invoice.status === status) && (!customer || invoice.customer.id === customer),
  ), [all, customer, needle, status])
  const clear = () => change({ q: null, status: null, customer: null })

  return <div className="page-shell invoices-page">
    <PageHeader title="All invoices" description="Track balances, collection progress and customer conversations." action={all && <div className="heading-balance"><span>Total outstanding</span><strong>{money(all.reduce((sum, invoice) => sum + invoice.outstandingAmount, 0))}</strong></div>} />
    <section className="surface invoice-register" aria-label="Invoice records">
      <div className="records-toolbar">
        <div><h2>Invoice register</h2><p>{all ? `${filtered.length} of ${all.length} invoices` : 'All collection records'}</p></div>
        <div className="record-filters">
          <SearchField value={q} onChange={value => change({ q: value })} label="Search invoices" placeholder="Invoice or customer" />
          <label className="select-control"><SlidersHorizontal size={15} /><select aria-label="Invoice status" value={status} onChange={event => change({ status: event.target.value })}>
            <option value="">All statuses</option>{Object.entries(invoiceStatuses).map(([value, entry]) => <option key={value} value={value}>{entry.label}</option>)}
          </select></label>
          <select aria-label="Invoice customer" value={customer} onChange={event => change({ customer: event.target.value })}>
            <option value="">All customers</option>{customers.map(entry => <option value={entry.id} key={entry.id}>{entry.name}</option>)}
          </select>
          {filtersActive && <Button variant="ghost" onClick={clear}>Clear filters</Button>}
        </div>
      </div>
      {query.isError ? <ErrorState error={query.error} retry={query.refetch} /> : query.isPending ? <TableSkeleton label="Loading invoices" />
        : filtered.length ? <InvoiceTable key={`${q}|${status}|${customer}`} invoices={filtered} selectedId={selected ?? undefined} onSelect={id => change({ invoice: id, tab: null }, false)} />
        : <EmptyState title={filtersActive ? 'No matching invoices' : 'No invoices yet'} action={filtersActive && <Button onClick={clear}>Clear filters</Button>}>{filtersActive ? 'Try a different search or filter.' : 'Imported invoices will appear here.'}</EmptyState>}
    </section>
    {selected && <InvoiceDetailPanel key={selected} id={selected} tab={tab} onTab={value => change({ tab: value === 'overview' ? null : value })} close={() => change({ invoice: null, tab: null })} />}
  </div>
}
