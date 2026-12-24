import { useLayoutEffect, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FunnelSimpleIcon, BuildingsIcon } from '@phosphor-icons/react'
import { useAdapter } from '../../app/adapter'
import { useMedia } from '../../app/use-media'
import { useUrlState } from '../../app/use-url-state'
import { InvoiceDetailPanel } from '../../components/invoice/InvoiceDetailPanel'
import { PageHeader } from '../../components/layout/AppLayout'
import { SplitWorkspace } from '../../components/layout/SplitWorkspace'
import { InvoiceTable } from '../../components/tables/InvoiceTable'
import { FilterSelect } from '../../components/ui/controls'
import { Button, EmptyState, ErrorState, SearchField, TableSkeleton } from '../../components/ui/primitives'
import { invoiceStatuses, money } from '../../lib/formatting'
import { queries } from '../../lib/query'

export function InvoicesPage() {
  const api = useAdapter()
  const query = useQuery(queries(api).invoices)
  const { params, change } = useUrlState()
  const docked = useMedia('(min-width: 960px)')
  const q = params.get('q') ?? ''
  const status = params.get('status') ?? ''
  const customer = params.get('customer') ?? ''
  const selected = params.get('invoice')
  const registerRef = useRef<HTMLElement>(null)
  const restoreInvoice = useRef<string | null>(null)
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
  const close = () => {
    restoreInvoice.current = selected
    change({ invoice: null, tab: null })
  }

  useLayoutEffect(() => {
    const id = restoreInvoice.current
    if (selected || !id || !registerRef.current) return
    restoreInvoice.current = null
    const frame = requestAnimationFrame(() => {
      const register = registerRef.current
      if (!register) return
      const row = [...register.querySelectorAll<HTMLButtonElement>('[data-invoice]')].find(button => button.dataset.invoice === id)
      const target = row ?? register.querySelector<HTMLInputElement>('input[type="search"]')
      target?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [selected])

  const inspector = selected && <InvoiceDetailPanel key={selected} id={selected} tab={tab} docked={docked} close={close} onTab={value => change({ tab: value === 'overview' ? null : value })} />
  const register = <section className="invoice-register" aria-label="Invoice records" ref={registerRef}>
    <div className="table-toolbar">
      <SearchField value={q} onChange={value => change({ q: value })} label="Search invoices" placeholder="Invoice or customer" />
      <div className="record-filters">
        <FilterSelect label="Invoice status" active={!!status} icon={<FunnelSimpleIcon size={15} aria-hidden="true" />} value={status} onChange={event => change({ status: event.target.value })}>
          <option value="">All statuses</option>{Object.entries(invoiceStatuses).map(([value, entry]) => <option key={value} value={value}>{entry.label}</option>)}
        </FilterSelect>
        <FilterSelect label="Invoice customer" active={!!customer} icon={<BuildingsIcon size={15} aria-hidden="true" />} value={customer} onChange={event => change({ customer: event.target.value })}>
          <option value="">All customers</option>{customers.map(entry => <option value={entry.id} key={entry.id}>{entry.name}</option>)}
        </FilterSelect>
        {filtersActive && <Button variant="ghost" size="small" onClick={clear}>Clear filters</Button>}
      </div>
    </div>
    {query.isError ? <ErrorState error={query.error} retry={query.refetch} /> : query.isPending ? <TableSkeleton label="Loading invoices" />
      : filtered.length ? <InvoiceTable key={`${q}|${status}|${customer}`} invoices={filtered} selectedId={selected ?? undefined} onSelect={id => change({ invoice: id, tab: null }, false)} />
      : <EmptyState title={filtersActive ? 'No matching invoices' : 'No invoices yet'} action={filtersActive && <Button onClick={clear}>Clear filters</Button>}>{filtersActive ? 'Try a different search or filter.' : 'Imported invoices will appear here.'}</EmptyState>}
  </section>

  return <div className="invoice-workspace">
    <PageHeader title="All invoices" action={all && <dl className="heading-balance" aria-live="polite"><dt>Total outstanding</dt><dd>{money(all.reduce((sum, invoice) => sum + invoice.outstandingAmount, 0))}</dd></dl>} />
    {docked ? <SplitWorkspace list={register} inspector={inspector || undefined} listSize="58%" listMin="350px" detailMin="350px" resizeLabel="Resize invoice inspector" />
      : <>{register}{inspector}</>}
  </div>
}
