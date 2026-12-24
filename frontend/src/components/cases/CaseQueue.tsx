import { CalendarXIcon, EnvelopeSimpleIcon, ShieldWarningIcon, WalletIcon } from '@phosphor-icons/react'
import type { Invoice, ReviewCase } from '../../types/domain'
import { money, reasons, stamp } from '../../lib/formatting'

export interface QueueItem { item: ReviewCase; invoice: Invoice }

export const reasonIcons = {
  dispute: ShieldWarningIcon,
  payment_claim: WalletIcon,
  missed_promise: CalendarXIcon,
  no_response: EnvelopeSimpleIcon,
}

const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

export function CaseQueue({ items, selectedId, onSelect }: { items: QueueItem[]; selectedId?: string; onSelect: (id: string) => void }) {
  return <ol role="list" className="case-queue-list" aria-label="Review cases" onKeyDown={event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !(event.target instanceof HTMLButtonElement)) return
    const buttons = [...event.currentTarget.querySelectorAll('button')]
    const index = buttons.indexOf(event.target)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
    event.preventDefault()
    buttons[next]?.focus()
  }}>
    {items.map(({ item, invoice }) => {
      const reason = reasons[item.reason]
      const Icon = reasonIcons[item.reason]
      return <li key={item.id}>
        <button type="button" className="case-row" data-case={item.id} aria-label={invoice.number} aria-describedby={`context-${item.id}`}
          aria-current={item.id === selectedId ? 'true' : undefined} onClick={() => onSelect(item.id)}>
          <span className={`reason-icon tone-${reason.tone}`}><Icon size={17} aria-hidden="true" /></span>
          <span className="case-row-body" id={`context-${item.id}`}>
            <strong className="case-row-customer" title={invoice.customer.name}>{invoice.customer.name}</strong>
            <span className="case-row-meta"><span>{invoice.number}</span><span className="case-row-reason">{reason.label}</span></span>
          </span>
          <span className="case-row-finance">
            <span className="amount">{money(invoice.outstandingAmount)}</span>
            <time dateTime={item.escalatedAt} title={`Escalated ${stamp(item.escalatedAt)}`}>{shortDate.format(new Date(item.escalatedAt))}</time>
          </span>
        </button>
      </li>
    })}
  </ol>
}
