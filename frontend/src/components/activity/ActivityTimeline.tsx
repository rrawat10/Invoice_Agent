import { ArrowRightIcon, CalendarDotsIcon, CaretDownIcon, CheckCircleIcon, EnvelopeSimpleIcon, PauseIcon, PlayIcon, PulseIcon, ReceiptIcon, ShieldWarningIcon, WalletIcon, XCircleIcon } from '@phosphor-icons/react'
import { Link } from 'react-router'
import type { ActivityEvent } from '../../types/domain'
import { date, dayKey, eventLabels, stamp, time } from '../../lib/formatting'
import { EmptyState, ExternalTrace, StatusBadge } from '../ui/primitives'

function eventMarker(event: ActivityEvent) {
  switch (event.type) {
    case 'agent_operation_failed': return { Icon: XCircleIcon, tone: 'red' }
    case 'dispute_detected': case 'invoice_escalated': case 'promise_missed': return { Icon: ShieldWarningIcon, tone: 'amber' }
    case 'payment_verification_requested': return { Icon: WalletIcon, tone: 'blue' }
    case 'decision_recorded': case 'payment_confirmed': return { Icon: CheckCircleIcon, tone: 'green' }
    case 'invoice_imported': case 'invoice_closed': return { Icon: ReceiptIcon, tone: 'neutral' }
    case 'reply_received': case 'reminder_sent': case 'reminder_simulated': return { Icon: EnvelopeSimpleIcon, tone: 'neutral' }
    case 'followup_scheduled': case 'promise_recorded': return { Icon: CalendarDotsIcon, tone: 'neutral' }
    case 'collection_paused': case 'agent_paused': return { Icon: PauseIcon, tone: 'neutral' }
    case 'collection_resumed': case 'agent_run_started': return { Icon: PlayIcon, tone: 'neutral' }
    default: return { Icon: PulseIcon, tone: 'neutral' }
  }
}

export function ActivityTimeline({ events, compact = false, simulated = false }: { events: ActivityEvent[]; compact?: boolean; simulated?: boolean }) {
  if (!events.length) return <EmptyState title="No activity found">Business events matching this view will appear here.</EmptyState>
  const grouped = new Map<string, ActivityEvent[]>()
  for (const event of [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
    const key = dayKey(event.at)
    const group = grouped.get(key)
    if (group) group.push(event)
    else grouped.set(key, [event])
  }
  return <div className={`timeline ${compact ? 'timeline-compact' : ''}`}>
    {[...grouped.values()].map(group => <section key={dayKey(group[0].at)} className="timeline-day">
      <h3>{date(group[0].at)}</h3>
      <div className="timeline-entries">{group.map(event => {
        const { Icon, tone } = eventMarker(event)
        return <details key={event.id} className="event-entry"><summary>
          <span className={`event-mark tone-${tone}`}><Icon size={16} aria-hidden="true" /></span>
          <span className="event-main"><strong>{simulated && event.type === 'reminder_sent' ? 'Reminder simulated' : eventLabels[event.type]}</strong><small>{event.description}</small></span>
          {!compact && <span className="event-entity"><strong>{event.customerName ?? 'Workspace'}</strong>{event.invoiceNumber && <small>{event.invoiceNumber}</small>}</span>}
          <span className="event-meta"><span className="event-actor">{event.actor}</span><time dateTime={event.at}>{time(event.at)}</time></span>
          <CaretDownIcon size={14} className="event-chevron" aria-hidden="true" />
        </summary><div className="event-body">
          {(event.customerName || event.invoiceId) && <div className="event-links">
            {event.invoiceId && !compact && <Link className="text-link" to={`/invoices?invoice=${encodeURIComponent(event.invoiceId)}`}>{event.invoiceNumber ?? 'Open invoice'}</Link>}
            {event.customerName && <Link className="text-link" to={`/invoices?q=${encodeURIComponent(event.customerName)}`}>{event.customerName}</Link>}
          </div>}
          {event.reason && <p>{event.reason}</p>}
          {(event.previousState || event.newState) && <div className="event-transition">{event.previousState && <StatusBadge status={event.previousState} />}{event.previousState && event.newState && <ArrowRightIcon size={14} aria-hidden="true" />}{event.newState && <StatusBadge status={event.newState} />}</div>}
          {event.agentRun && <div className="trace-info"><p>Run {event.agentRun.id} · {event.agentRun.trigger} · {event.agentRun.status}</p><p>{stamp(event.agentRun.startedAt)}{event.agentRun.finishedAt ? ` – ${stamp(event.agentRun.finishedAt)}` : ''}</p><ExternalTrace href={event.agentRun.traceUrl} /></div>}
        </div></details>
      })}</div>
    </section>)}
  </div>
}
