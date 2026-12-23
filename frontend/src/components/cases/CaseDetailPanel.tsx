import { ArrowLeft, ArrowUpRight, FileText, MessageSquareText, ShieldAlert, X } from 'lucide-react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { useAdapter } from '../../app/adapter'
import { decisions, stamp } from '../../lib/formatting'
import { queries } from '../../lib/query'
import { EmailMessage, InvoiceSummary } from '../invoice/InvoiceDetails'
import { Button, ErrorState, StatusBadge, TableSkeleton } from '../ui/primitives'
import { CaseResolutionForm } from './CaseResolutionForm'

export function CaseDetailPanel({ id, invoiceId, close, onResolved, mobile }: { id: string; invoiceId: string; close: () => void; onResolved: () => void; mobile: boolean }) {
  const api = useAdapter()
  const item = useQuery(queries(api).reviewCase(id))
  const invoice = useQuery(queries(api).invoice(invoiceId))
  const failure = item.error ?? invoice.error
  if (failure || !invoice.data || !item.data) return <section className="case-panel surface" aria-label="Case details">
    <div className="panel-top"><strong>Case details</strong><Button size="icon" variant="ghost" onClick={close} aria-label="Close case details"><X size={18} /></Button></div>
    {failure ? <ErrorState error={failure} retry={() => Promise.all([item.refetch(), invoice.refetch()])} /> : <TableSkeleton label="Loading case details" />}
  </section>
  const record = item.data
  const document = invoice.data
  return <section className="case-panel surface" aria-label="Case details">
    <div className="panel-top">
      {mobile ? <Button variant="ghost" onClick={close}><ArrowLeft size={16} /> Back to queue</Button> : <span><FileText size={15} /> Case details</span>}
      <div className="panel-tools">
        <Link className="button button-ghost case-invoice-link" to={`/invoices?invoice=${encodeURIComponent(document.id)}`}>Open full invoice <ArrowUpRight size={14} aria-hidden="true" /></Link>
        {!mobile && <Button size="icon" variant="ghost" onClick={close} aria-label="Close case details"><X size={18} /></Button>}
      </div>
    </div>
    <div className="case-panel-scroll" tabIndex={0} role="region" aria-label="Invoice summary and case evidence">
      <div className="case-identity"><div><h2>{document.number}</h2><p>{document.customer.name} <span>· {document.customer.contactName}</span></p></div><StatusBadge status={document.status} /></div>
      <InvoiceSummary invoice={document} showContact />
      <section className="case-section">
        <h3><ShieldAlert size={16} /> Why this needs review</h3>
        <p className="case-rationale">{record.rationale}</p>
      </section>
      <section className="case-section source-section">
        <h3><MessageSquareText size={16} /> Customer email</h3>
        {record.sourceMessage ? <EmailMessage compact message={record.sourceMessage} /> : <p className="muted">No customer email triggered this escalation.</p>}
      </section>
      {!!record.extracted.length && <section className="case-section extracted-section">
        <h3>Details from the reply</h3>
        <dl className="extracted-grid">{record.extracted.map((field, index) => <div key={index}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>
      </section>}
    </div>
    <div className="case-panel-footer">
      {record.resolution ? <><h3>Resolution</h3><p><strong>{decisions[record.resolution.action].label}</strong> · {stamp(record.resolution.resolvedAt)}</p>{record.resolution.note && <p className="preserve-text">{record.resolution.note}</p>}</>
        : <><h3>Record a decision</h3><CaseResolutionForm key={record.id} item={record} onResolved={onResolved} /></>}
    </div>
  </section>
}
