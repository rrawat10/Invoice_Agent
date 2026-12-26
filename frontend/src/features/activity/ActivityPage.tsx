import { AgentRuns } from '../operations/AgentRuns'
import { NavLink, useLocation } from 'react-router'
import { useMemo, useState } from 'react'
import { CalendarBlankIcon, FunnelSimpleIcon, UserCircleIcon } from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import { useAdapter } from '../../app/adapter'
import { ActivityTimeline } from '../../components/activity/ActivityTimeline'
import { FilterSelect } from '../../components/ui/controls'
import { PageHeader } from '../../components/layout/AppLayout'
import { Button, ErrorState, SearchField, TableSkeleton } from '../../components/ui/primitives'
import { dayKey, eventLabels } from '../../lib/formatting'
import { queries } from '../../lib/query'

export function ActivityPage() {
  const runs = useLocation().pathname.endsWith('/runs')
  return <div className="page-shell activity-page">
    <PageHeader title="Activity" />
    <nav className="ops-tabs" aria-label="Activity sections">
      <NavLink end to="/activity">Business activity</NavLink>
      <NavLink to="/activity/runs">Agent runs</NavLink>
    </nav>
    {runs ? <AgentRuns /> : <BusinessActivity />}
  </div>
}



function BusinessActivity() {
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

  return <>
    <div className="ops-event-count"><span className="activity-count">{activity.data && `${events.length} ${events.length === 1 ? 'event' : 'events'} · IST`}</span></div>
    <section className="activity-surface" aria-labelledby="activity-heading">
      <h2 className="sr-only" id="activity-heading">Business activity</h2>
      <div className="table-toolbar event-filters">
        <SearchField value={q} onChange={value => { setQ(value); setLimit(18) }} label="Search activity" placeholder="Invoice or customer" />
        <div className="record-filters">
          <FilterSelect label="Event type" icon={<FunnelSimpleIcon size={15} aria-hidden="true" />} active={!!type} value={type} onValueChange={selected => { setType(selected); setLimit(18) }}>
            <option value="">All event types</option>{Object.entries(eventLabels).map(([key, label]) => <option key={key} value={key}>{api.mode === 'mock' && key === 'reminder_sent' ? 'Reminder simulated' : label}</option>)}
          </FilterSelect>
          <FilterSelect label="Event actor" icon={<UserCircleIcon size={15} aria-hidden="true" />} active={!!actor} value={actor} onValueChange={selected => { setActor(selected); setLimit(18) }}>
            <option value="">All actors</option><option value="agent">Agent</option><option value="system">System</option><option value="human">Human</option>
          </FilterSelect>
        </div>
        <div className="date-toolbar"><CalendarBlankIcon size={16} aria-hidden="true" />
          <label>From <input type="date" value={from} max={to || undefined} onChange={event => { setFrom(event.target.value); setLimit(18) }} /></label>
          <label>To <input type="date" value={to} min={from || undefined} onChange={event => { setTo(event.target.value); setLimit(18) }} /></label>
        </div>
        {hasFilters && <Button variant="ghost" onClick={clear}>Clear filters</Button>}
      </div>
      {activity.isError ? <ErrorState error={activity.error} retry={activity.refetch} /> : activity.isPending ? <TableSkeleton label="Loading activity" />
        : <ActivityTimeline events={events.slice(0, limit)} simulated={api.mode === 'mock'} />}
      {events.length > limit && <div className="timeline-footer"><Button onClick={() => setLimit(limit + 18)}>Show more events</Button></div>}
    </section>
  </>
}
