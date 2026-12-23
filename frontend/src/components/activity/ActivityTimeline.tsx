import { Activity, ArrowRight, CalendarClock, CheckCircle2, ChevronDown, CircleX, FileText, Mail, ShieldAlert } from 'lucide-react'
import type { ActivityEvent } from '../../types/domain'
import { date, dayKey, eventLabels, stamp, time } from '../../lib/formatting'
import { Badge, EmptyState, ExternalTrace, StatusBadge } from '../ui/primitives'

function eventIcon(event: ActivityEvent) {
  if (event.type === 'agent_operation_failed') return CircleX
  if (event.type.includes('reply') || event.type === 'reminder_sent') return Mail
  if (event.type === 'decision_recorded' || event.type === 'payment_confirmed') return CheckCircle2
  if (event.type === 'invoice_imported') return FileText
  if (['dispute_detected', 'payment_verification_requested', 'invoice_escalated', 'promise_missed'].includes(event.type)) return ShieldAlert
  if (event.type === 'followup_scheduled' || event.type === 'promise_recorded') return CalendarClock
  return Activity
}

export function ActivityTimeline({ events, compact = false }: { events: ActivityEvent[]; compact?: boolean }) {
  if (!events.length) return <EmptyState title="No activity found">Business events matching this view will appear here.</EmptyState>
  const grouped = new Map<string, ActivityEvent[]>()
  for (const event of [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
    const key = dayKey(event.at)
    grouped.set(key, [...grouped.get(key) ?? [], event])
  }
  return <div className={`timeline ${compact ? 'timeline-compact' : ''}`}>
    {[...grouped.values()].map(group => <section key={dayKey(group[0].at)} className="timeline-day">
      <h3>{date(group[0].at)}</h3>
      <div className="timeline-entries">{group.map(event => {
        const Icon = eventIcon(event)
        return <details key={event.id} className="event-entry"><summary>
          <span className={`event-mark ${Icon === CircleX ? 'event-failure' : Icon === ShieldAlert ? 'event-alert' : Icon === CheckCircle2 ? 'event-success' : ''}`}><Icon size={16} /></span>
          <span className="event-main"><strong>{eventLabels[event.type]}</strong><small>{event.description}</small></span>
          {!compact && <span className="event-entity"><strong>{event.customerName ?? 'Workspace'}</strong>{event.invoiceNumber && <small>{event.invoiceNumber}</small>}</span>}
          <span className="event-actor"><Badge>{event.actor}</Badge></span><time dateTime={event.at}>{time(event.at)}</time><ChevronDown size={15} className="event-chevron" />
        </summary><div className="event-body">
          {event.customerName && <p>{event.customerName} · {event.invoiceNumber ?? ''}</p>}
          {event.reason && <p>{event.reason}</p>}
          {(event.previousState || event.newState) && <div className="event-transition">{event.previousState && <StatusBadge status={event.previousState} />}{event.previousState && event.newState && <ArrowRight size={14} />}{event.newState && <StatusBadge status={event.newState} />}</div>}
          {event.agentRun && <div className="trace-info"><p>Run {event.agentRun.id} · {event.agentRun.trigger} · {event.agentRun.status}</p><p>{stamp(event.agentRun.startedAt)}{event.agentRun.finishedAt ? ` – ${stamp(event.agentRun.finishedAt)}` : ''}</p><ExternalTrace href={event.agentRun.traceUrl} /></div>}
        </div></details>
      })}</div>
    </section>)}
  </div>
}
