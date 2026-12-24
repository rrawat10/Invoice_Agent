import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FunnelSimpleIcon, ListBulletsIcon, SortDescendingIcon } from '@phosphor-icons/react'
import { useAdapter } from '../../app/adapter'
import { useMedia } from '../../app/use-media'
import { useUrlState } from '../../app/use-url-state'
import { CaseDetailPanel } from '../../components/cases/CaseDetailPanel'
import { CaseQueue } from '../../components/cases/CaseQueue'
import type { QueueItem } from '../../components/cases/CaseQueue'
import { SplitWorkspace } from '../../components/layout/SplitWorkspace'
import { FilterSelect } from '../../components/ui/controls'
import { Button, EmptyState, ErrorState, SearchField, TableSkeleton } from '../../components/ui/primitives'
import { money, reasons } from '../../lib/formatting'
import { queries } from '../../lib/query'

const reasonOptions = ['payment_claim', 'dispute', 'missed_promise', 'no_response'] as const
const sortOptions: { id: string; label: string; compare: (a: QueueItem, b: QueueItem) => number }[] = [
  { id: 'newest', label: 'Newest escalation', compare: (a, b) => Date.parse(b.item.escalatedAt) - Date.parse(a.item.escalatedAt) },
  { id: 'oldest', label: 'Oldest escalation', compare: (a, b) => Date.parse(a.item.escalatedAt) - Date.parse(b.item.escalatedAt) },
  { id: 'balance-desc', label: 'Highest balance', compare: (a, b) => b.invoice.outstandingAmount - a.invoice.outstandingAmount },
  { id: 'balance-asc', label: 'Lowest balance', compare: (a, b) => a.invoice.outstandingAmount - b.invoice.outstandingAmount },
  { id: 'customer', label: 'Customer A–Z', compare: (a, b) => a.invoice.customer.name.localeCompare(b.invoice.customer.name) },
  { id: 'customer-desc', label: 'Customer Z–A', compare: (a, b) => b.invoice.customer.name.localeCompare(a.invoice.customer.name) },
  { id: 'invoice', label: 'Invoice number ↑', compare: (a, b) => a.invoice.number.localeCompare(b.invoice.number, undefined, { numeric: true }) },
  { id: 'invoice-desc', label: 'Invoice number ↓', compare: (a, b) => b.invoice.number.localeCompare(a.invoice.number, undefined, { numeric: true }) },
  { id: 'reply', label: 'Latest reply', compare: (a, b) => (Date.parse(b.item.lastResponseAt ?? '') || 0) - (Date.parse(a.item.lastResponseAt ?? '') || 0) },
  { id: 'reply-oldest', label: 'Oldest reply', compare: (a, b) => (Date.parse(a.item.lastResponseAt ?? '') || Infinity) - (Date.parse(b.item.lastResponseAt ?? '') || Infinity) },
  { id: 'reason', label: 'Review reason A–Z', compare: (a, b) => reasons[a.item.reason].label.localeCompare(reasons[b.item.reason].label) },
  { id: 'reason-desc', label: 'Review reason Z–A', compare: (a, b) => reasons[b.item.reason].label.localeCompare(reasons[a.item.reason].label) },
]

export function AttentionPage() {
  const api = useAdapter()
  const { params, change } = useUrlState()
  const wide = useMedia('(min-width: 960px)')
  const cases = useQuery(queries(api).cases)
  const invoices = useQuery(queries(api).invoices)
  const q = params.get('q') ?? ''
  const filter = params.get('filter')
  const resolved = filter === 'resolved'
  const reason = reasonOptions.find(value => value === filter)
  const sort = sortOptions.find(option => option.id === params.get('sort')) ?? sortOptions[0]
  const selection = params.get('case')

  const rows = useMemo(() => {
    const byId = new Map(invoices.data?.map(invoice => [invoice.id, invoice]))
    return (cases.data ?? []).flatMap(item => {
      const invoice = byId.get(item.invoiceId)
      return invoice ? [{ item, invoice }] : []
    })
  }, [cases.data, invoices.data])

  const openCases = cases.data?.filter(item => item.status === 'open') ?? []
  const openIds = new Set(openCases.map(item => item.invoiceId))
  const exposure = invoices.data?.filter(invoice => openIds.has(invoice.id)).reduce((sum, invoice) => sum + invoice.outstandingAmount, 0)
  const needle = q.trim().toLowerCase()
  const filtered = rows.filter(({ item, invoice }) =>
    item.status === (resolved ? 'resolved' : 'open') && (!reason || item.reason === reason)
    && (!needle || [invoice.number, invoice.customer.name, ...item.extracted.map(field => field.value)].some(text => text.toLowerCase().includes(needle))),
  ).sort(sort.compare)
  const active = selection && selection !== 'none' ? rows.find(row => row.item.id === selection) : undefined
  const selected = active ?? (wide && selection !== 'none' && !needle && !resolved ? filtered[0] : undefined)
  const index = filtered.findIndex(row => row.item.id === selected?.item.id)
  const error = cases.error ?? invoices.error
  const loading = cases.isPending || invoices.isPending
  const choose = (id: string) => change({ case: id }, false)
  const close = () => {
    change({ case: 'none' })
    if (selected) requestAnimationFrame(() => {
      const button = [...document.querySelectorAll<HTMLButtonElement>('.case-row')].find(item => item.dataset.case === selected.item.id)
      button?.focus()
    })
  }

  const queue = <section className="review-queue" aria-label="Review queue">
    <header className="queue-heading">
      <h1>Needs attention</h1>
      <div className="queue-exposure" aria-live="polite">
        <strong>{exposure === undefined ? '—' : money(exposure)}</strong>
        <span>under review</span>
      </div>
    </header>
    <div className="queue-controls">
      <div className="view-switch" role="group" aria-label="Case view">
        <button type="button" aria-label="All open cases" aria-pressed={!resolved} onClick={() => change({ filter: null, case: null })}>Open{cases.data && <span>{openCases.length}</span>}</button>
        <button type="button" aria-label="Resolved cases" aria-pressed={resolved} onClick={() => change({ filter: 'resolved', case: null })}>Resolved{cases.data && <span>{cases.data.length - openCases.length}</span>}</button>
      </div>
      <div className="queue-search-line">
        <SearchField value={q} onChange={value => change({ q: value, case: null })} label="Search cases" placeholder="Invoice, customer, reference" />
      </div>
      <div className="queue-facets">
        {!resolved && <FilterSelect label="Case reason" value={reason ?? ''} active={!!reason} icon={<FunnelSimpleIcon size={15} aria-hidden="true" />}
          onChange={event => change({ filter: event.target.value || null, case: null })}>
          <option value="">All reasons</option>{reasonOptions.map(value => <option key={value} value={value}>{reasons[value].plural}</option>)}
        </FilterSelect>}
        <FilterSelect label="Sort cases" value={sort.id} icon={<SortDescendingIcon size={15} aria-hidden="true" />}
          onChange={event => change({ sort: event.target.value === 'newest' ? null : event.target.value })}>
          {sortOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </FilterSelect>
      </div>
    </div>
    <div className="queue-scroller">
      {error ? <ErrorState error={error} retry={() => Promise.all([cases.refetch(), invoices.refetch()])} /> : loading ? <TableSkeleton label="Loading review queue" />
        : filtered.length ? <CaseQueue items={filtered} selectedId={selected?.item.id} onSelect={choose} />
        : <EmptyState title={needle || reason ? 'No matching cases' : resolved ? 'No resolved cases yet' : 'You’re all caught up'}
          action={(needle || reason) && <Button onClick={() => change({ q: null, filter: resolved ? 'resolved' : null, case: null })}>Clear filters</Button>}>
          {needle || reason ? 'Try another search or reason.' : resolved ? 'Cases will appear here after a decision.' : 'New exceptions will appear here when they need your review.'}
        </EmptyState>}
    </div>
    {!loading && !error && <footer className="workspace-footer"><span>{filtered.length} {filtered.length === 1 ? 'case' : 'cases'}</span><span>Escalation dates in IST</span></footer>}
  </section>

  const inspector = selected && <CaseDetailPanel id={selected.item.id} invoiceId={selected.invoice.id}
    mobile={!wide} close={close} onResolved={() => change({ case: null })}
    position={index >= 0 ? { current: index + 1, total: filtered.length } : undefined}
    previous={index > 0 ? () => choose(filtered[index - 1].item.id) : undefined}
    next={index >= 0 && index + 1 < filtered.length ? () => choose(filtered[index + 1].item.id) : undefined} />

  if (!wide) return <div className="workspace-view">{inspector ?? queue}</div>
  return <div className="workspace-view"><SplitWorkspace list={queue} listSize="40%" listMin="345px" detailMin="375px" resizeLabel="Resize review detail panel"
    inspector={inspector ?? <div className="workspace-idle">
      <ListBulletsIcon size={25} aria-hidden="true" /><h2>{loading ? 'Loading review cases' : 'Select a case to review'}</h2>
      {!loading && <p>Case details, source evidence and decision controls open here.</p>}
    </div>} /></div>
}
