export type InvoiceStatus = 'pending' | 'chasing' | 'promised' | 'disputed' | 'awaiting_payment' | 'missed_promise' | 'no_response' | 'paid' | 'closed'
export type CaseReason = 'payment_claim' | 'dispute' | 'missed_promise' | 'no_response'
export type CaseResolution = 'confirm_payment' | 'payment_not_received' | 'resolve_dispute' | 'resume_collection' | 'close_invoice'
export type Actor = 'agent' | 'system' | 'human'
export type EventType =
  | 'invoice_imported' | 'agent_run_started' | 'reminder_sent' | 'reminder_simulated' | 'reply_received'
  | 'promise_recorded' | 'dispute_detected' | 'payment_verification_requested'
  | 'collection_paused' | 'followup_scheduled' | 'promise_missed' | 'invoice_escalated'
  | 'decision_recorded' | 'collection_resumed' | 'payment_confirmed' | 'invoice_closed'
  | 'agent_operation_failed' | 'settings_updated' | 'agent_paused' | 'collection_sequence_completed'
export interface Customer { id: string; name: string; contactName: string; email: string }
export interface ScheduledAction { label: string; scheduledAt: string }
export interface CollectionStage {
  id: string
  label: string
  day: number
  state: 'scheduled' | 'sent' | 'simulated' | 'paused' | 'cancelled' | 'failed'
  at: string | null
}
export interface PaymentPromise {
  id: string
  amount: number
  dueAt: string
  state: 'active' | 'missed' | 'fulfilled' | 'cancelled'
}
export interface Invoice {
  id: string
  number: string
  customer: Customer
  invoiceDate: string
  dueDate: string
  originalAmount: number
  outstandingAmount: number
  daysOverdue: number
  status: InvoiceStatus
  stage: string
  lastContactAt: string | null
  nextAction: ScheduledAction | null
  stages: CollectionStage[]
  paymentPromise: PaymentPromise | null
  version: number
}
export interface EmailMessage {
  id: string
  invoiceIds: string[]
  direction: 'inbound' | 'outbound'
  sender: string
  recipient?: string | null
  subject: string
  body: string
  sentAt: string
  sourceRef: string
  attachments: { name: string; sizeBytes?: number; contentType?: string }[]
}
export interface ReviewCase {
  id: string
  invoiceId: string
  reason: CaseReason
  status: 'open' | 'resolved'
  escalatedAt: string
  lastResponseAt: string | null
  rationale: string
  extracted: { label: string; value: string }[]
  sourceMessage: EmailMessage | null
  allowedActions: CaseResolution[]
  resolution: { action: CaseResolution; note: string; resolvedAt: string } | null
  version: number
}
export interface AgentRun {
  id: string
  trigger: string
  invoiceId?: string
  customerId?: string
  status: 'started' | 'completed' | 'failed'
  startedAt: string
  finishedAt: string | null
  traceId?: string
  traceUrl?: string
}
export interface ActivityEvent {
  id: string
  type: EventType
  at: string
  actor: Actor
  invoiceId?: string
  invoiceNumber?: string
  customerName?: string
  description: string
  reason?: string
  previousState?: InvoiceStatus
  newState?: InvoiceStatus
  agentRun?: AgentRun
}
export interface AgentStatus {
  processing: 'idle' | 'running' | 'paused' | 'failed'
  mailbox: 'connected' | 'disconnected' | 'error'
  lastSyncAt: string | null
  canStart: boolean
  canPause: boolean
}
export interface AgentSettings {
  demo?:boolean
  version: number
  emailMode: 'dry_run' | 'real'
  timing: 'demo' | 'real'
  secondsPerDay: number
  graceDays: number
  playbook: { id: string; label: string; day: number }[]
  schedule: { id: string; delaySeconds: number }[]
  authorizedRecipients: string[]
  canEdit: boolean
}
export type DemoScenario = 'dispute' | 'payment_claim' | 'promise' | 'missed_promise' | 'no_response'
export type SettingsPatch = Pick<AgentSettings, 'version' | 'timing' | 'secondsPerDay' | 'graceDays'>
export interface ResolutionInput { action: CaseResolution; note: string; version: number }

export interface Generation {
  model: string; state: string; durationMs: number
  input?: number; output?: number; cached?: number; reasoning?: number
  estimatedUsd?: number; ratesPerMillion?: number[]
}
export interface RunRecord extends AgentRun {
  invoiceIds: string[]
  receivedAt: string
  usage: { mode?: string; localInjection?: boolean; timing?:Record<string,number|null>; attempt?:number; generations: Generation[]; tools: { name: string; state: string; durationMs: number }[]; promptVersion: string; decisions?: {action:string;invoices:string[]}[]; validation?:string; failureClass?:string } | null
  actions: {type:string; description:string; reason?:string}[]
}
export interface Operations {
  verified:number; closedUnpaid:number; due:number; deliveryIssues:number
  heartbeat:string|null; model:string; fallback:string|null; unmatched:{id:string;at:string;subject:string;body:string}[]
}

export interface DemoState {
  active: { sample:number; tag:string; invoices:string[]; submitted?:boolean; accepted?:boolean }|null
  real:boolean; enabled:boolean; clock:string; seconds:number; mailbox:string; syncedAt:string|null
  steps:number[]; schedule:{kind:string;at:string;wall:string;step:number|null}[]
  scenarios:{sample:number;body:string;invoices:{id:string;customer:string;due:string;amount:number}[]}[]
  reminders:number; inbound:boolean
}
