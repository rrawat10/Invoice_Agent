import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { SortingState } from '@tanstack/react-table'
import { ListFilter } from 'lucide-react'
import { useAdapter } from '../../app/adapter'
import { useMedia } from '../../app/use-media'
import { useUrlState } from '../../app/use-url-state'
import { CaseDetailPanel } from '../../components/cases/CaseDetailPanel'
import { PageHeader } from '../../components/layout/AppLayout'
import { CaseTable } from '../../components/tables/CaseTable'
import type { QueueRow } from '../../components/tables/CaseTable'
import { Button, EmptyState, ErrorState, SearchField, TableSkeleton } from '../../components/ui/primitives'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '../../components/ui/resizable'
import { money, reasons } from '../../lib/formatting'
import { queries } from '../../lib/query'
import type { CaseReason } from '../../types/domain'

const filters = [
  { id: 'open', label: 'All open cases' },
  ...(['payment_claim', 'dispute', 'missed_promise', 'no_response'] as const).map(id => ({ id, label: reasons[id].plural })),
  { id: 'resolved', label: 'Resolved cases' },
]

export function AttentionPage() {
  const api = useAdapter()
  const [sorting, setSorting] = useState<SortingState>([{ id: 'escalated', desc: true }])
  const { params, change } = useUrlState()
  const wide = useMedia('(min-width: 980px)')
  const cases = useQuery(queries(api).cases)
  const invoices = useQuery(queries(api).invoices)
  const q = params.get('q') ?? ''
  const requestedFilter = params.get('filter')
  const filter = filters.some(item => item.id === requestedFilter) ? requestedFilter! : 'open'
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
  const filtered = useMemo(() => rows.filter(({ item, invoice }: QueueRow) => {
    if (filter === 'resolved' ? item.status !== 'resolved' : item.status !== 'open' || (filter !== 'open' && item.reason !== filter as CaseReason)) return false
    return !needle || [invoice.number, invoice.customer.name, ...item.extracted.map(field => field.value)].some(text => text.toLowerCase().includes(needle))
  }), [filter, needle, rows])
  const first = filtered.reduce<QueueRow | undefined>((latest, row) => !latest || Date.parse(row.item.escalatedAt) > Date.parse(latest.item.escalatedAt) ? row : latest, undefined)
  const selected = selection === 'none' ? undefined : selection
    ? rows.find(row => row.item.id === selection)
    : wide && filter === 'open' && !needle ? first : undefined
  const failure = cases.error ?? invoices.error
  const pending = cases.isPending || invoices.isPending
  const clear = () => change({ q: null, filter: null, case: null })
  const queue = <section className="queue-card surface" aria-labelledby="queue-title">
    <div className="queue-toolbar"><h2 id="queue-title">Review queue</h2>
      <SearchField value={q} onChange={value => change({ q: value, case: null })} label="Search cases" placeholder="Invoice, name, ref." />
    </div>
    <label className="mobile-case-filter">
      <ListFilter size={16} aria-hidden="true" />
      <select aria-label="Case filter" value={filter} onChange={event => change({ filter: event.target.value === 'open' ? null : event.target.value, case: null })}>
        {filters.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
      </select>
    </label>
    <div className="queue-filters" role="group" aria-label="Case filters">
      {filters.map(entry => <button key={entry.id} type="button" aria-label={entry.label} aria-pressed={filter === entry.id} onClick={() => change({ filter: entry.id === 'open' ? null : entry.id, case: null })}>
        {entry.id === 'open' ? 'Open' : entry.id === 'resolved' ? 'Resolved' : entry.id === 'payment_claim' ? 'Payments' : entry.label}
      </button>)}
    </div>
    {failure ? <ErrorState error={failure} retry={() => Promise.all([cases.refetch(), invoices.refetch()])} /> : pending ? <TableSkeleton label="Loading review queue" />
      : filtered.length ? <CaseTable rows={filtered} sorting={sorting} onSortingChange={setSorting} selectedId={selected?.item.id} onSelect={id => change({ case: id }, false)} />
      : <EmptyState title={needle || filter !== 'open' ? 'No matching cases' : 'You’re all caught up'} action={(needle || filter !== 'open') && <Button onClick={clear}>Clear filters</Button>}>
        {needle || filter !== 'open' ? 'Try a different search or case filter.' : 'New exceptions will appear here when the agent needs a decision.'}
      </EmptyState>}
  </section>

  const detail = selected && <CaseDetailPanel key={selected.item.id} id={selected.item.id} invoiceId={selected.invoice.id}
    mobile={!wide} close={() => change({ case: 'none' })} onResolved={() => change({ case: null })} />

  if (detail && !wide) return <div className="page-shell mobile-detail-page">{detail}</div>
  return <div className="page-shell attention-page">
    <PageHeader title="Needs attention" description="Review exceptions before collections can proceed." action={
      <dl className="attention-metrics" aria-label="Review queue summary">
        <div className="metric"><dt>Open cases</dt><dd>{cases.data ? openCases.length : '—'}</dd></div>
        <div className="metric"><dt>Balance under review</dt><dd>{exposure !== undefined && cases.data ? money(exposure) : '—'}</dd></div>
      </dl>
    } />
    {detail
      ? <ResizablePanelGroup className="review-layout review-split" style={{ height: 'var(--review-height)' }}>
        <ResizablePanel id="queue" defaultSize="55%" minSize="370px">{queue}</ResizablePanel>
        <ResizableHandle />
        <ResizablePanel id="detail" defaultSize="45%" minSize="365px">{detail}</ResizablePanel>
      </ResizablePanelGroup>
      : <div className="review-layout review-single">{queue}</div>}
  </div>
}
