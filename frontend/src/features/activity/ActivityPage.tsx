import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAdapter } from '../../app/adapter'
import { ActivityTimeline } from '../../components/activity/ActivityTimeline'
import { PageHeader } from '../../components/layout/AppLayout'
import { Button, ErrorState, SearchField, TableSkeleton } from '../../components/ui/primitives'
import { dayKey, eventLabels } from '../../lib/formatting'
import { queries } from '../../lib/query'

export function ActivityPage() {
  const api = useAdapter()
  const activity = useQuery(queries(api).activity)
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const [actor, setActor] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [limit, setLimit] = useState(18)
  const hasFilters = q || type || actor || from || to
  const all = activity.data
  const events = useMemo(() => [...(all ?? [])].filter(event => {
    const key = dayKey(event.at)
    const value = q.trim().toLowerCase()
    return (!value || `${event.invoiceNumber ?? ''} ${event.customerName ?? ''}`.toLowerCase().includes(value))
      && (!type || event.type === type) && (!actor || event.actor === actor) && (!from || key >= from) && (!to || key <= to)
  }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [actor, all, from, q, to, type])
  const clear = () => { setQ(''); setType(''); setActor(''); setFrom(''); setTo(''); setLimit(18) }

  return <div className="page-shell activity-page">
    <PageHeader title="Activity" description="Follow the business events behind every collection decision." />
    <section className="surface activity-surface" aria-label="Business activity">
      <div className="records-toolbar activity-toolbar">
        <div><h2>Business activity</h2><p>{activity.data ? `${events.length} ${events.length === 1 ? 'event' : 'events'} · IST` : 'Collection events'}</p></div>
        <div className="record-filters">
          <SearchField value={q} onChange={value => { setQ(value); setLimit(18) }} label="Search activity" placeholder="Invoice or customer" />
          <select aria-label="Event type" value={type} onChange={event => { setType(event.target.value); setLimit(18) }}><option value="">All event types</option>{Object.entries(eventLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          <select aria-label="Event actor" value={actor} onChange={event => { setActor(event.target.value); setLimit(18) }}><option value="">All actors</option><option value="agent">Agent</option><option value="system">System</option><option value="human">Human</option></select>
        </div>
      </div>
      <div className="date-toolbar"><label>From <input type="date" value={from} max={to || undefined} onChange={event => { setFrom(event.target.value); setLimit(18) }} /></label>
        <label>To <input type="date" value={to} min={from || undefined} onChange={event => { setTo(event.target.value); setLimit(18) }} /></label>
        {hasFilters && <Button variant="ghost" onClick={clear}>Clear filters</Button>}</div>
      {activity.isError ? <ErrorState error={activity.error} retry={activity.refetch} /> : activity.isPending ? <TableSkeleton label="Loading activity" />
        : <ActivityTimeline events={events.slice(0, limit)} />}
      {events.length > limit && <div className="timeline-footer"><Button onClick={() => setLimit(limit + 18)}>Show more events</Button></div>}
    </section>
  </div>
}
