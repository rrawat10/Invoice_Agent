import type { ActivityEvent, AgentSettings, AgentStatus, CaseReason, Customer, DemoScenario, EmailMessage, Invoice, ReviewCase } from '../types/domain'
import { allowedDecisions, reasons } from '../lib/formatting'

interface SeedInvoice {
  customer: string; contactName: string; email: string; number: string
  invoiceDate: string; dueDate: string; amount: number
}
export interface Dataset {
  invoices: SeedInvoice[]
  playbook: AgentSettings['playbook']
  replies: { invoiceIds: string[]; body: string }[]
}
export interface DemoState {
  invoices: Invoice[]; cases: ReviewCase[]; messages: EmailMessage[]
  activity: ActivityEvent[]; settings: AgentSettings; agent: AgentStatus
}

const names = [
  'Arrowfield Trading', 'Northstar Steelworks', 'Coral Packaging', 'Meridian Agro Exports', 'Keystone Logistics',
  'Harbourline Polymers', 'Frostline Cold Chain', 'Mosaic Textiles', 'Silverline Auto Components', 'Aster Fertilisers',
  'Bluepeak Tea Estates', 'Saffron Pharma Distribution', 'Seabridge Seafoods', 'Crown Electricals', 'Ember Spice Company',
  'Apex Hardware Supply', 'Clearspan Glassworks', 'Cedar Jute Mills', 'Daybreak Foods', 'Crosswind Freight',
]
const contacts = ['Ravi Menon', 'Ananya Rao', 'Neha Shah', 'Aditya Nair', 'Nisha Mehta', 'Sanjay Joshi']
const amounts = [135600, 98200, 186420, 324780, 71200, 142800, 91000, 214500, 119980, 176400, 78600, 162750, 98500, 247250, 58000, 310000, 85000, 197500, 69500, 122500, 115000, 98000, 378000, 460500, 269500, 250000, 198500, 264000, 435000, 169500, 171000, 294000, 285000, 189000, 397000, 198500, 427000, 298000, 231500, 473000, 297000, 301500, 285970]
const number = (index: number) => `INV-${101 + index}`
const firstAmounts = amounts.slice(0, -1).reduce((sum, value) => sum + value, 0)
export const publicDataset: Dataset = {
  invoices: amounts.map((amount, index) => {
    const customerIndex = index < 20 ? Math.floor(index / 2) : 10 + Math.floor((index - 20) * 10 / 23)
    const name = names[customerIndex]
    return {
      customer: name, contactName: contacts[customerIndex % contacts.length],
      email: `accounts@${name.toLowerCase().replaceAll(' ', '-')}.example`, number: number(index),
      invoiceDate: `2026-10-${String(10 + index % 17).padStart(2, '0')}`,
      dueDate: index < 8 ? ['2026-11-22', '2026-11-27', '2026-11-30', '2026-12-02', '2026-11-28', '2026-11-25', '2026-11-29', '2026-12-01'][index] : `2026-11-${20 + index % 10}`,
      amount: index === 42 ? 9_888_360 - firstAmounts : amount,
    }
  }),
  playbook: [{ id: '1', label: 'Reminder', day: 0 }, { id: '2', label: 'Follow-up', day: 3 }, { id: '3', label: 'Final notice', day: 7 }],
  replies: [
    { invoiceIds: ['INV-103'], body: 'Hi team,\n\nWe’ve put INV-103 on hold. Two of the ten steel coils arrived damaged. Could you issue a credit note for the affected quantity? We’ll release the remaining payment once the credit note is received.\n\nRegards,\nAccounts Payable' },
    { invoiceIds: ['INV-104'], body: 'We transferred the full balance yesterday via NEFT. The payment reference is DEMO-NEFT-104. Could you check and confirm receipt?' },
    { invoiceIds: ['INV-107'], body: 'We expect to release the full amount on 19 December. Please hold off on further reminders until then.' },
    { invoiceIds: ['INV-106'], body: 'The invoice rate differs from the purchase order. Please review the unit price and send a revised invoice.' },
    { invoiceIds: ['INV-112'], body: 'Payment was sent yesterday. Reference DEMO-NEFT-112. Please confirm once it is reconciled.' },
    { invoiceIds: ['INV-109', 'INV-110'], body: 'We’re arranging payment for both INV-109 and INV-110 on 30 December.' },
  ],
}

const seedNow = Date.parse('2026-12-23T10:00:00+05:30')
const dayMs = 86_400_000
const earlier = (hours: number) => new Date(seedNow - hours * 3_600_000).toISOString()
export const schedule = (settings: Pick<AgentSettings, 'timing' | 'secondsPerDay' | 'playbook'>) =>
  settings.playbook.map(stage => ({ id: stage.id, delaySeconds: stage.day * (settings.timing === 'real' ? 86400 : settings.secondsPerDay) }))

export const scenarioCopy: Record<DemoScenario, { body: string; rationale: string }> = {
  dispute: { body: 'Two line items were damaged in transit. Please issue a credit note before we release payment.', rationale: 'The customer disputes part of the invoice and requests a credit note. Review the disputed items before resuming collection.' },
  payment_claim: { body: 'We paid the full balance via NEFT. Reference DEMO-TRANSFER. Please check receipt.', rationale: 'The customer reports a bank transfer. Verify the payment against bank records before marking the invoice paid.' },
  promise: { body: 'We will pay the full outstanding amount tomorrow. Please pause the reminders until then.', rationale: 'The customer committed to a payment date and amount.' },
  missed_promise: { body: 'We will pay the outstanding balance by the agreed date.', rationale: 'The promised payment date passed without a recorded payment. Review the commitment before resuming collection.' },
  no_response: { body: '', rationale: 'The final notice was sent and the response grace period elapsed without a reply.' },
}

export function makeCase(invoice: Invoice, reason: CaseReason, at: string, email: EmailMessage | null, id: string): ReviewCase {
  const paymentRef = email?.body.match(/(?:DEMO-[A-Z]+-?[\d]*|\b[A-Z]{4,}[A-Z\d]*\d{8,}\b)/)?.[0]
  return {
    id, invoiceId: invoice.id, reason, status: 'open', escalatedAt: at, lastResponseAt: email?.sentAt ?? null,
    rationale: reason === 'dispute' && invoice.number === 'INV-103'
      ? 'The customer reports damaged goods and is withholding payment pending a credit note. Collection is paused for review.'
      : scenarioCopy[reason].rationale,
    extracted: [
      ...(reason === 'dispute' && invoice.number === 'INV-103' ? [{ label: 'Reported issue', value: '2 of 10 coils damaged' }, { label: 'Requested action', value: 'Credit note' }] : []),
      ...(paymentRef ? [{ label: 'Payment reference', value: paymentRef }] : []),
      ...(reason === 'missed_promise' && invoice.paymentPromise ? [{ label: 'Commitment', value: new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(invoice.paymentPromise.dueAt)) }] : []),
    ],
    sourceMessage: email, allowedActions: [...allowedDecisions[reason]], resolution: null, version: 1,
  }
}

export function activityFor(id: string, type: ActivityEvent['type'], at: string, actor: ActivityEvent['actor'], description: string, invoice?: Invoice, extra?: Partial<ActivityEvent>): ActivityEvent {
  return { id, type, at, actor, description, invoiceId: invoice?.id, invoiceNumber: invoice?.number, customerName: invoice?.customer.name, ...extra }
}

export function makeSeed(dataset: Dataset): DemoState {
  const settings: AgentSettings = {
    version: 1, emailMode: 'dry_run', timing: 'demo', secondsPerDay: 30, graceDays: 2,
    playbook: dataset.playbook, schedule: [], authorizedRecipients: [], canEdit: true,
  }
  settings.schedule = schedule(settings)
  const customers = new Map<string, Customer>()
  const invoices: Invoice[] = dataset.invoices.map((row, index) => {
    const customer = customers.get(row.customer) ?? { id: `customer-${customers.size + 1}`, name: row.customer, contactName: row.contactName, email: row.email }
    customers.set(row.customer, customer)
    const pending = index > 16 && index % 4 === 0
    const stage = pending ? 0 : index % settings.playbook.length
    const lastContactAt = pending ? null : earlier(2 + index * 3)
    const nextAt = new Date(seedNow + (index + 1) * 45 * 60_000).toISOString()
    return {
      id: row.number, number: row.number, customer, invoiceDate: row.invoiceDate, dueDate: row.dueDate,
      originalAmount: row.amount, outstandingAmount: row.amount, daysOverdue: Math.max(0, Math.floor((seedNow - Date.parse(row.dueDate)) / dayMs)),
      status: pending ? 'pending' : 'chasing', stage: pending ? 'Queued' : settings.playbook[stage].label,
      lastContactAt, nextAction: { label: pending ? settings.playbook[0].label : settings.playbook[stage + 1]?.label ?? 'Review response', scheduledAt: nextAt },
      stages: settings.playbook.map((step, stepIndex) => ({
        ...step, state: !pending && stepIndex <= stage ? 'sent' : 'scheduled',
        at: pending || stepIndex > stage ? (stepIndex === (pending ? 0 : stage + 1) ? nextAt : null) : earlier(2 + index * 3 + (stage - stepIndex) * 72),
      })),
      paymentPromise: null, version: 1,
    }
  })
  const invoiceMap = new Map(invoices.map(invoice => [invoice.id, invoice]))
  const messages: EmailMessage[] = invoices.filter(invoice => invoice.lastContactAt).map(invoice => ({
    id: `out-${invoice.id}`, invoiceIds: [invoice.id], direction: 'outbound', sender: 'Accounts Receivable',
    subject: `Payment reminder: ${invoice.number}`, body: `Hi ${invoice.customer.contactName},\n\nA reminder that ${invoice.number} is outstanding. Could you share the expected payment date?\n\nAccounts Receivable`,
    sentAt: invoice.lastContactAt!, sourceRef: `fixture/out/${invoice.id}`, attachments: [],
  }))
  const replies: EmailMessage[] = dataset.replies.map((reply, index) => ({
    id: `reply-${index + 1}`, invoiceIds: reply.invoiceIds, direction: 'inbound',
    sender: invoiceMap.get(reply.invoiceIds[0])?.customer.email ?? 'Customer accounts',
    subject: `Re: ${reply.invoiceIds.join(', ')} · Payment reminder`, body: reply.body,
    sentAt: earlier(1.5 + index * 2), sourceRef: `fixture/reply-${index + 1}`, attachments: [],
  }))
  messages.push(...replies)
  const caseSpecs: [string, CaseReason, RegExp?][] = [
    ['INV-103', 'dispute', /coil|damaged/i], ['INV-104', 'payment_claim', /NEFT|UTR/i],
    ['INV-107', 'missed_promise', /pay|release/i], ['INV-118', 'no_response'],
    ['INV-106', 'dispute', /rate|price/i], ['INV-112', 'payment_claim', /paid|payment was sent/i],
    ['INV-127', 'no_response'], ['INV-142', 'no_response'],
  ]
  const cases = caseSpecs.flatMap(([id, reason, match], index) => {
    const invoice = invoiceMap.get(id)
    if (!invoice) return []
    const email = match ? replies.find(reply => reply.invoiceIds.includes(id) && match.test(reply.body)) ?? null : null
    const at = earlier(index * 5 + 0.5)
    const day = Date.parse(at)
    if (email && Date.parse(email.sentAt) >= day) email.sentAt = new Date(day - 10 * 60_000).toISOString()
    if (email && reason === 'missed_promise') email.sentAt = new Date(day - dayMs * 5).toISOString()
    invoice.status = reasons[reason].status
    invoice.nextAction = null
    if (reason === 'no_response') {
      // The sample replies are independent test alternatives. The seeded silence scenario excludes them from this invoice's history.
      invoice.stage = settings.playbook.at(-1)!.label
      invoice.stages = invoice.stages.map((stage, stepIndex) => ({ ...stage, state: 'sent', at: new Date(day - dayMs * (settings.graceDays + settings.playbook.at(-1)!.day - settings.playbook[stepIndex].day)).toISOString() }))
      invoice.lastContactAt = invoice.stages.at(-1)!.at
    } else {
      if (id === 'INV-103' || id === 'INV-104') {
        invoice.stage = (settings.playbook[1] ?? settings.playbook[0]).label
        invoice.lastContactAt = earlier(index * 5 + 5)
        invoice.stages = invoice.stages.map((stage, stepIndex) => ({ ...stage, state: stepIndex < 2 ? 'sent' : 'paused', at: stepIndex < 2 ? earlier(index * 5 + 5 + (1 - stepIndex) * 72) : null }))
      } else invoice.stages = invoice.stages.map(stage => stage.state === 'scheduled' ? { ...stage, state: 'paused', at: null } : stage)
    }
    if (reason === 'missed_promise') invoice.paymentPromise = { id: 'seed-promise', amount: invoice.outstandingAmount, dueAt: new Date(day - dayMs).toISOString(), state: 'missed' }
    return [makeCase(invoice, reason, at, email, `case-${id}`)]
  })
  const silenceIds = new Set(cases.filter(item => item.reason === 'no_response').map(item => item.invoiceId))
  const includedMessages = messages.flatMap(message => {
    const invoiceIds = message.direction === 'inbound' ? message.invoiceIds.filter(id => !silenceIds.has(id)) : message.invoiceIds
    const invoice = invoiceMap.get(invoiceIds[0])
    if (!invoice) return []
    if (message.direction === 'inbound') return [{ ...message, invoiceIds }]
    return [{ ...message, subject: `${invoice.stage}: ${invoice.number}`, sentAt: invoice.lastContactAt ?? message.sentAt }]
  })
  const promised = invoiceMap.get('INV-109')
  if (promised) {
    promised.status = 'promised'
    promised.nextAction = null
    promised.paymentPromise = { id: 'seed-active', amount: promised.outstandingAmount, dueAt: '2026-12-30T12:00:00+05:30', state: 'active' }
    promised.stages = promised.stages.map(stage => stage.state === 'scheduled' ? { ...stage, state: 'paused', at: null } : stage)
  }
  const activity = [
    ...invoices.map(invoice => activityFor(`import-${invoice.id}`, 'invoice_imported', earlier(300), 'system', 'Imported into the collections workspace.', invoice)),
    ...includedMessages.flatMap(message => message.invoiceIds.map(id => activityFor(
      `event-${message.id}-${id}`, message.direction === 'inbound' ? 'reply_received' : 'reminder_sent', message.sentAt, 'agent',
      message.direction === 'inbound' ? 'Customer reply recorded in the invoice conversation.' : 'Reminder recorded in the dry-run history.', invoiceMap.get(id),
    ))),
    ...cases.flatMap(item => {
      const invoice = invoiceMap.get(item.invoiceId)
      const detected = { dispute: 'dispute_detected', payment_claim: 'payment_verification_requested', missed_promise: 'promise_missed', no_response: 'invoice_escalated' } as const
      return [
        activityFor(`event-${item.id}`, detected[item.reason], item.escalatedAt, 'agent', `${reasons[item.reason].label} flagged for review.`, invoice, { reason: item.rationale, previousState: item.reason === 'missed_promise' ? 'promised' : 'chasing', newState: invoice?.status }),
        activityFor(`pause-${item.id}`, 'collection_paused', item.escalatedAt, 'system', 'Automated reminders were paused for human review.', invoice, { reason: item.rationale }),
      ]
    }),
  ]
  if (promised) activity.push(activityFor('seed-promised', 'promise_recorded', earlier(14), 'agent', 'A payment commitment was recorded and follow-ups were paused.', promised, { previousState: 'chasing', newState: 'promised' }))
  return { invoices, cases, messages: includedMessages, activity, settings, agent: { processing: 'idle', mailbox: 'disconnected', lastSyncAt: null, canStart: true, canPause: false } }
}
