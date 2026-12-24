import { ArrowLeftIcon, ArrowSquareOutIcon, CaretDownIcon, CaretUpIcon, EnvelopeSimpleIcon, XIcon } from '@phosphor-icons/react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useAdapter } from '../../app/adapter'
import { date, decisions, money, reasons, stamp } from '../../lib/formatting'
import { queries } from '../../lib/query'
import { EmailMessage } from '../invoice/InvoiceDetails'
import { Button, ErrorState, StatusBadge, TableSkeleton } from '../ui/primitives'
import { CaseResolutionForm } from './CaseResolutionForm'
import { reasonIcons } from './CaseQueue'

export function CaseDetailPanel({ id, invoiceId, close, onResolved, mobile, position, previous, next }: {
  id: string
  invoiceId: string
  close: () => void
  onResolved: () => void
  mobile: boolean
  position?: { current: number; total: number }
  previous?: () => void
  next?: () => void
}) {
  const api = useAdapter()
  const item = useQuery(queries(api).reviewCase(id))
  const invoice = useQuery(queries(api).invoice(invoiceId))
  const back = useRef<HTMLButtonElement>(null)
  const reading = useRef<HTMLDivElement>(null)
  useEffect(() => { if (mobile) back.current?.focus({ preventScroll: true }) }, [mobile])
  useEffect(() => { reading.current?.scrollTo({ top: 0 }) }, [id])
  const failure = item.error ?? invoice.error
  const record = item.data
  const document = invoice.data
  const ReasonIcon = record ? reasonIcons[record.reason] : null
  const invoicePath = `/invoices?invoice=${encodeURIComponent(invoiceId)}`

  return <section className="case-panel record-inspector" aria-label="Case details">
    <div className="inspector-toolbar">
      {mobile
        ? <Button ref={back} variant="ghost" onClick={close}><ArrowLeftIcon size={16} aria-hidden="true" />Back to queue</Button>
        : <div className="case-stepper" aria-label="Position in the review queue">
          <Button size="icon" variant="ghost" aria-label="Previous case" title="Previous case" onClick={previous} disabled={!previous}><CaretUpIcon size={15} /></Button>
          <Button size="icon" variant="ghost" aria-label="Next case" title="Next case" onClick={next} disabled={!next}><CaretDownIcon size={15} /></Button>
          {position && <span>{position.current} of {position.total}</span>}
        </div>}
      <div className="inspector-tools">
        {document && <Link className="button button-ghost case-invoice-link" to={invoicePath}>Open full invoice <ArrowSquareOutIcon size={14} aria-hidden="true" /></Link>}
        {!mobile && <Button size="icon" variant="ghost" onClick={close} aria-label="Close case details" title="Close case details"><XIcon size={17} /></Button>}
      </div>
    </div>
    {failure ? <ErrorState error={failure} retry={() => Promise.all([item.refetch(), invoice.refetch()])} />
      : !record || !document ? <TableSkeleton label="Loading case details" />
      : <>
        <div className="inspector-scroll" ref={reading} tabIndex={0} role="region" aria-label="Invoice summary and case evidence">
          <header className="case-identity">
            <div>
              <div className="record-state"><span className={`status-light ${record.status === 'resolved' ? 'success-light' : 'idle-light'}`} aria-hidden="true" />
                {record.status === 'resolved' ? 'Resolved case' : 'Open case'}<span className="middot" aria-hidden="true">·</span><StatusBadge status={document.status} />
              </div>
              <h2>{document.number}</h2><p>{document.customer.name}</p>
            </div>
            <dl className="record-balance"><dt>Outstanding</dt><dd>{money(document.outstandingAmount)}</dd></dl>
          </header>
          <dl className="record-properties">
            <div><dt>Original amount</dt><dd className="amount">{money(document.originalAmount)}</dd></div>
            <div><dt>Due date</dt><dd>{date(document.dueDate)}{document.daysOverdue > 0 && document.outstandingAmount > 0 && <small className="overdue">{document.daysOverdue} days overdue</small>}</dd></div>
            <div><dt>Collection stage</dt><dd>{document.stage}</dd></div>
            <div><dt>Next action</dt><dd>{document.nextAction?.label ?? 'None scheduled'}{document.nextAction && <small>{stamp(document.nextAction.scheduledAt)}</small>}</dd></div>
          </dl>
          <div className="case-reading">
            <aside className="case-assessment" aria-label="Review assessment">
              <section>
                <h3>Review assessment</h3>
                <div className={`assessment-reason tone-${reasons[record.reason].tone}`}>
                  {ReasonIcon && <ReasonIcon size={17} aria-hidden="true" />}{reasons[record.reason].label}
                </div>
                <p>{record.rationale}</p>
              </section>
              {record.extracted.length > 0 && <section className="case-extracted">
                <h3>From the reply</h3>
                <dl>{record.extracted.map((field, index) => <div key={index}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>
              </section>}
            </aside>
            <section className="case-evidence" aria-labelledby="evidence-heading">
              <div className="evidence-heading"><h3 id="evidence-heading"><EnvelopeSimpleIcon size={18} aria-hidden="true" />Customer email</h3>
                {record.sourceMessage && <Link className="text-link" to={`${invoicePath}&tab=conversation`}>Full conversation <ArrowSquareOutIcon size={13} aria-hidden="true" /></Link>}
              </div>
              {record.sourceMessage ? <EmailMessage compact message={record.sourceMessage} /> : <p className="case-no-email muted">No customer email triggered this escalation.</p>}
            </section>
          </div>
        </div>
        <div className="case-panel-footer">
          {record.resolution ? <div><h3>Resolution</h3><p><strong>{decisions[record.resolution.action].label}</strong> · {stamp(record.resolution.resolvedAt)}</p>{record.resolution.note && <p className="preserve-text">{record.resolution.note}</p>}</div>
            : <><div><h3>Record a decision</h3><p>Changes require confirmation.</p></div><CaseResolutionForm key={record.id} item={record} onResolved={onResolved} /></>}
        </div>
      </>}
  </section>
}
