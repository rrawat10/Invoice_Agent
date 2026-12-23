import { ArrowDownLeft, ArrowUpRight, CalendarDays, Check, Clock, Mail, Paperclip, Timer, Wallet } from 'lucide-react'
import { date, money, stamp } from '../../lib/formatting'
import type { EmailMessage as Message, Invoice } from '../../types/domain'
import { Badge, EmptyState } from '../ui/primitives'

export function InvoiceSummary({ invoice, showContact = false }: { invoice: Invoice; showContact?: boolean }) {
  return <div className="invoice-summary">
    <dl className="invoice-facts">
      <div><dt>Outstanding</dt><dd className="balance">{money(invoice.outstandingAmount)}</dd></div>
      <div><dt>Original amount</dt><dd className="amount">{money(invoice.originalAmount)}</dd></div>
      <div><dt>Due date</dt><dd>{date(invoice.dueDate)}</dd></div>
      <div><dt>Overdue</dt><dd className={invoice.daysOverdue && invoice.outstandingAmount ? 'overdue' : ''}>{invoice.daysOverdue ? `${invoice.daysOverdue} days` : '—'}</dd></div>
    </dl>
    {showContact && <div className="invoice-meta"><span><Mail size={14} aria-hidden="true" />{invoice.customer.email}</span><span><Timer size={14} aria-hidden="true" />{invoice.stage}</span></div>}
  </div>
}

export function CollectionProgress({ invoice }: { invoice: Invoice }) {
  return <section className="detail-section"><h3>Collection sequence</h3><ol className="collection-progress">
    {invoice.stages.map(stage => <li key={stage.id}>
      <span className={`stage-icon stage-${stage.state}`}>{stage.state === 'sent' ? <Check size={14} /> : <Clock size={14} />}</span>
      <span><strong>{stage.label}</strong><small>Day {stage.day}{stage.at ? ` · ${stamp(stage.at)}` : ''}</small></span>
      <Badge tone={stage.state === 'sent' ? 'green' : stage.state === 'paused' ? 'amber' : stage.state === 'failed' ? 'red' : 'neutral'}>{stage.state[0].toUpperCase() + stage.state.slice(1)}</Badge>
    </li>)}
  </ol></section>
}

export function InvoiceOverview({ invoice }: { invoice: Invoice }) {
  return <div className="overview-content">
    <section className="detail-section"><h3>Customer contact</h3><p><Mail size={15} /> <span>{invoice.customer.contactName} · {invoice.customer.email}</span></p></section>
    <section className="detail-section"><h3>Current collection stage</h3><p><Timer size={15} /> <span>{invoice.stage}{invoice.lastContactAt && ` · Last contacted ${stamp(invoice.lastContactAt)}`}</span></p></section>
    <section className="detail-section"><h3>Next scheduled action</h3><p><CalendarDays size={15} /> <span>{invoice.nextAction ? `${invoice.nextAction.label} · ${stamp(invoice.nextAction.scheduledAt)}` : 'No action scheduled'}</span></p></section>
    {invoice.paymentPromise && <section className="detail-section"><h3>Payment commitment</h3><p><Wallet size={15} /> <span>{money(invoice.paymentPromise.amount)} due {date(invoice.paymentPromise.dueAt)} · {invoice.paymentPromise.state}</span></p></section>}
    <CollectionProgress invoice={invoice} />
  </div>
}

export function EmailMessage({ message, compact = false }: { message: Message; compact?: boolean }) {
  return <article className={`email-message email-${message.direction} ${compact ? 'email-compact' : ''}`}>
    <div className="email-top"><span className="email-icon">{message.direction === 'inbound' ? <ArrowDownLeft size={17} aria-hidden="true" /> : <ArrowUpRight size={17} aria-hidden="true" />}</span><div><strong>{message.sender}</strong><time dateTime={message.sentAt}>{stamp(message.sentAt)}</time>{compact && <div className="email-source">Source <code>{message.sourceRef}</code></div>}</div>{!compact && <span className="email-direction">{message.direction === 'inbound' ? 'Received' : 'Sent'}</span>}</div>
    <h4>{message.subject}</h4>
    <p className="email-body">{message.body}</p>
    {message.attachments.length > 0 && <ul className="attachment-list" aria-label="Attachment metadata">{message.attachments.map((file, index) => <li key={`${file.name}-${index}`}><Paperclip size={14} />{file.name}{file.contentType ? ` · ${file.contentType}` : ''}{file.sizeBytes === undefined ? '' : ` · ${Math.ceil(file.sizeBytes / 1024)} KB`}</li>)}</ul>}
    {!compact && message.invoiceIds.length > 1 && <div className="message-linked">Linked invoices <span>{message.invoiceIds.join(', ')}</span></div>}
    {!compact && <div className="email-source">Source <code>{message.sourceRef}</code></div>}
  </article>
}

export function ConversationThread({ messages }: { messages: Message[] }) {
  if (!messages.length) return <EmptyState title="No messages yet">Inbound and outbound email records will appear here.</EmptyState>
  return <div className="conversation-thread">{[...messages].sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt)).map(message => <EmailMessage key={message.id} message={message} />)}</div>
}
