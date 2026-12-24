import type { CaseReason, CaseResolution, EventType, InvoiceStatus } from '../../types/domain'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 })
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
export const money = (amount: number) => inr.format(amount)
export const date = (value: string | null | undefined) => value ? day.format(new Date(value)) : '—'
export const time = (value: string) => clock.format(new Date(value))
export const stamp = (value: string | null | undefined) => value ? `${date(value)}, ${time(value)}` : '—'
export const dayKey = (value: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date(value))

export const invoiceStatuses: Record<InvoiceStatus, { label: string; tone: string }> = {
  pending: { label: 'Pending', tone: 'neutral' }, chasing: { label: 'Chasing', tone: 'blue' },
  promised: { label: 'Promised', tone: 'green' }, disputed: { label: 'Disputed', tone: 'red' },
  awaiting_payment: { label: 'Awaiting payment confirmation', tone: 'blue' },
  missed_promise: { label: 'Missed promise', tone: 'amber' }, no_response: { label: 'No response', tone: 'neutral' },
  paid: { label: 'Paid', tone: 'green' }, closed: { label: 'Closed', tone: 'neutral' },
}

export const reasons: Record<CaseReason, { label: string; plural: string; tone: string; status: InvoiceStatus }> = {
  dispute: { label: 'Dispute', plural: 'Disputes', tone: 'red', status: 'disputed' },
  payment_claim: { label: 'Payment confirmation', plural: 'Payment confirmation', tone: 'blue', status: 'awaiting_payment' },
  missed_promise: { label: 'Missed promise', plural: 'Missed promises', tone: 'amber', status: 'missed_promise' },
  no_response: { label: 'No response', plural: 'No response', tone: 'neutral', status: 'no_response' },
}

export const decisions: Record<CaseResolution, { label: string; description: string; status: InvoiceStatus; note?: boolean }> = {
  confirm_payment: { label: 'Confirm payment received', description: 'Confirm the full outstanding balance was received. This marks the invoice paid and cancels future reminders.', status: 'paid' },
  payment_not_received: { label: 'Mark not received and resume', description: 'Record that the payment was not received and return this invoice to the collection sequence.', status: 'chasing' },
  resolve_dispute: { label: 'Resolve dispute and resume', description: 'Mark the dispute resolved and return the invoice to the collection sequence.', status: 'chasing' },
  resume_collection: { label: 'Resume chasing', description: 'Return this invoice to the collection sequence.', status: 'chasing' },
  close_invoice: { label: 'Close invoice', description: 'Close the invoice and cancel future reminders. The outstanding balance is removed from collections without being recorded as payment.', status: 'closed', note: true },
}

export const allowedDecisions: Record<CaseReason, CaseResolution[]> = {
  dispute: ['resolve_dispute', 'close_invoice'], payment_claim: ['confirm_payment', 'payment_not_received'],
  missed_promise: ['resume_collection', 'close_invoice'], no_response: ['resume_collection', 'close_invoice'],
}

export const eventLabels: Record<EventType, string> = {
  invoice_imported: 'Invoice imported', agent_run_started: 'Agent run started', reminder_sent: 'Reminder sent', reminder_simulated: 'Reminder simulated',
  reply_received: 'Customer reply received', promise_recorded: 'Payment promise recorded', dispute_detected: 'Dispute detected',
  payment_verification_requested: 'Payment verification requested', collection_paused: 'Collection paused',
  followup_scheduled: 'Follow-up scheduled', promise_missed: 'Promise deadline missed', invoice_escalated: 'Invoice escalated',
  decision_recorded: 'Human decision recorded', collection_resumed: 'Collection resumed', payment_confirmed: 'Payment confirmed',
  invoice_closed: 'Invoice closed', agent_operation_failed: 'Agent operation failed', settings_updated: 'Settings updated', agent_paused: 'Agent paused', collection_sequence_completed: 'Collection sequence completed',
}

export function interval(seconds: number) {
  if (seconds === 0) return 'Immediately'
  if (seconds % 86400 === 0) return `${seconds / 86400}d`
  if (seconds % 3600 === 0) return `${seconds / 3600}h`
  if (seconds % 60 === 0) return `${seconds / 60}m`
  return `${Math.floor(seconds / 60) ? `${Math.floor(seconds / 60)}m ` : ''}${seconds % 60}s`
}
