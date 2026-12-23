import { activityFor, makeCase, makeSeed, publicDataset, scenarioCopy, schedule } from '../../fixtures/seed'
import type { Dataset, DemoState } from '../../fixtures/seed'
import type { ActivityEvent, DemoScenario, EmailMessage, Invoice, ResolutionInput, SettingsPatch } from '../../types/domain'
import { allowedDecisions, decisions, reasons } from '../formatting'
import { ApiError } from './contracts'
import type { DataAdapter } from './contracts'

interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void }
const get = <T extends { id: string }>(items: T[], id: string, label: string) => {
  const item = items.find(row => row.id === id)
  if (!item) throw new ApiError(`${label} could not be found.`, 404)
  return item
}
const descending = (events: ActivityEvent[]) => [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

export class MockAdapter implements DataAdapter {
  readonly mode = 'mock'
  readonly datasetLabel: string
  private readonly key: string
  private state: DemoState

  constructor(private readonly dataset: Dataset = publicDataset, private readonly store: Store = localStorage, assignment = false) {
    this.datasetLabel = assignment ? 'Local assignment dataset' : 'Synthetic demo dataset'
    this.key = `ledger-mock-v1-${assignment ? 'assignment' : 'demo'}`
    this.state = this.read() ?? makeSeed(dataset)
  }

  private read(): DemoState | null {
    try {
      const data: DemoState | null = JSON.parse(this.store.getItem(this.key) ?? 'null')
      return data?.invoices && data.settings && data.agent ? data : null
    } catch { return null }
  }

  private snapshot() { return this.read() ?? this.state }
  private save(state: DemoState) {
    try { this.store.setItem(this.key, JSON.stringify(state)) }
    catch { throw new ApiError('Browser storage is unavailable. Enable local storage before changing demo records.', 507) }
    this.state = state
  }
  private change<T>(update: (state: DemoState) => T) {
    const state = structuredClone(this.snapshot())
    const result = update(state)
    this.save(state)
    return structuredClone(result)
  }
  private event(state: DemoState, type: ActivityEvent['type'], actor: ActivityEvent['actor'], description: string, invoice?: Invoice, extra?: Partial<ActivityEvent>) {
    state.activity.unshift(activityFor(crypto.randomUUID(), type, new Date().toISOString(), actor, description, invoice, extra))
  }

  async invoices() { return structuredClone(this.snapshot().invoices) }
  async invoice(id: string) { return get(await this.invoices(), id, 'Invoice') }
  async messages(id: string) {
    const state = this.snapshot()
    get(state.invoices, id, 'Invoice')
    return structuredClone(state.messages.filter(message => message.invoiceIds.includes(id)).sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt)))
  }
  async invoiceActivity(id: string) { return (await this.activity()).filter(event => event.invoiceId === id) }
  async cases() { return structuredClone(this.snapshot().cases) }
  async reviewCase(id: string) { return get(await this.cases(), id, 'Case') }
  async activity() { return structuredClone(descending(this.snapshot().activity)) }
  async settings() { return structuredClone(this.snapshot().settings) }
  async agentStatus() { return structuredClone(this.snapshot().agent) }
  async reset() { this.save(makeSeed(this.dataset)) }

  async resolve(id: string, input: ResolutionInput) {
    return this.change(state => {
      const item = get(state.cases, id, 'Case')
      if (item.version !== input.version || item.status !== 'open') throw new ApiError('This case changed. The latest record has been loaded.', 409)
      if (!allowedDecisions[item.reason].includes(input.action) || !item.allowedActions.includes(input.action)) throw new ApiError('This decision is unavailable for the case.', 422)
      const note = input.note.trim()
      if ((decisions[input.action].note && !note) || note.length > 1000) throw new ApiError('Enter a resolution note of 1–1,000 characters.', 422)
      const invoice = get(state.invoices, item.invoiceId, 'Invoice')
      const previousState = invoice.status
      const decision = decisions[input.action]
      const at = new Date().toISOString()
      const finished = decision.status === 'paid' || decision.status === 'closed'
      invoice.status = decision.status
      invoice.version++
      invoice.nextAction = null
      if (finished) {
        invoice.outstandingAmount = 0
        invoice.stages = invoice.stages.map(stage => stage.state === 'sent' ? stage : { ...stage, state: 'cancelled', at: null })
      } else {
        // A resumed mock case begins a new collection cycle with the configured schedule.
        invoice.stages = state.settings.playbook.map((stage, index) => ({
          ...stage, state: 'scheduled', at: new Date(Date.parse(at) + state.settings.schedule[index].delaySeconds * 1000).toISOString(),
        }))
        invoice.stage = 'Queued'
        invoice.nextAction = { label: invoice.stages[0].label, scheduledAt: invoice.stages[0].at! }
      }
      item.status = 'resolved'
      item.version++
      item.allowedActions = []
      item.resolution = { action: input.action, note, resolvedAt: at }
      this.event(state, 'decision_recorded', 'human', decision.label, invoice, { previousState, newState: invoice.status, reason: note || decision.description })
      const outcome = invoice.status === 'paid' ? 'payment_confirmed' : invoice.status === 'closed' ? 'invoice_closed' : 'collection_resumed'
      const descriptions = { payment_confirmed: 'The outstanding balance was confirmed received.', invoice_closed: 'The invoice was closed by a reviewer.', collection_resumed: 'The invoice returned to the reminder sequence.' }
      this.event(state, outcome, 'system', descriptions[outcome], invoice, { previousState, newState: invoice.status, reason: note || decision.description })
      return item
    })
  }

  async updateSettings(input: SettingsPatch) {
    return this.change(state => {
      if (input.version !== state.settings.version) throw new ApiError('Settings changed. Refresh and try again.', 409)
      if (!Number.isInteger(input.secondsPerDay) || input.secondsPerDay < 5 || input.secondsPerDay > 3600 || !Number.isInteger(input.graceDays) || input.graceDays < 1 || input.graceDays > 30 || !['demo', 'real'].includes(input.timing)) {
        throw new ApiError('Enter 5–3,600 seconds per day and a grace period of 1–30 days.', 422)
      }
      state.settings = { ...state.settings, ...input, version: state.settings.version + 1 }
      state.settings.schedule = schedule(state.settings)
      this.event(state, 'settings_updated', 'human', 'Collection timing was updated.', undefined, { reason: 'The new timing applies to newly scheduled demo cycles.' })
      return state.settings
    })
  }

  async startAgent() {
    return this.change(state => {
      if (!state.agent.canStart) throw new ApiError('The simulator is already active.', 409)
      state.agent = { ...state.agent, processing: 'running', canStart: false, canPause: true }
      this.event(state, 'agent_run_started', 'human', 'Demo simulator enabled.', undefined, { reason: 'Scenarios can be run manually. No mailbox or model is connected.' })
      return state.agent
    })
  }

  async pauseAgent() {
    return this.change(state => {
      if (!state.agent.canPause) throw new ApiError('The simulator is not active.', 409)
      state.agent = { ...state.agent, processing: 'paused', canStart: true, canPause: false }
      this.event(state, 'agent_paused', 'human', 'Demo simulator paused.')
      return state.agent
    })
  }

  async simulate(scenario: DemoScenario) {
    return this.change(state => {
      if (state.agent.processing === 'paused') throw new ApiError('Enable the simulator before running a scenario.', 409)
      const invoice = state.invoices.find(row =>
        (row.status === 'pending' || row.status === 'chasing') && !state.cases.some(item => item.invoiceId === row.id && item.status === 'open')
        && (scenario !== 'no_response' || !state.messages.some(message => message.direction === 'inbound' && message.invoiceIds.includes(row.id))),
      )
      if (!invoice) throw new ApiError('No eligible invoices remain. Reset the demo to run this scenario again.', 422)
      const previousState = invoice.status
      const at = new Date()
      const copy = scenarioCopy[scenario]
      let message: EmailMessage | null = null
      if (copy.body) {
        const id = crypto.randomUUID()
        message = {
          id, invoiceIds: [invoice.id], direction: 'inbound', sender: invoice.customer.email,
          subject: `Re: Payment reminder for ${invoice.number}`, body: copy.body,
          sentAt: scenario === 'missed_promise' ? new Date(+at - 172_800_000).toISOString() : at.toISOString(), sourceRef: `simulation/${id}`, attachments: [],
        }
        state.messages.push(message)
        this.event(state, 'reply_received', 'agent', 'Simulated customer reply recorded.', invoice)
      }
      invoice.version++
      invoice.nextAction = null
      invoice.stages = invoice.stages.map(stage => stage.state === 'scheduled' ? { ...stage, state: 'paused', at: null } : stage)
      if (scenario === 'promise' || scenario === 'missed_promise') {
        invoice.paymentPromise = {
          id: crypto.randomUUID(), amount: invoice.outstandingAmount,
          dueAt: new Date(+at + (scenario === 'promise' ? 1 : -1) * 86_400_000).toISOString(),
          state: scenario === 'promise' ? 'active' : 'missed',
        }
      }
      if (scenario === 'promise') {
        invoice.status = 'promised'
        this.event(state, 'promise_recorded', 'agent', 'Simulated payment commitment recorded.', invoice, { previousState, newState: invoice.status, reason: copy.rationale })
      } else {
        invoice.status = reasons[scenario].status
        if (scenario === 'no_response') {
          const grace = state.settings.graceDays * (state.settings.timing === 'real' ? 86400 : state.settings.secondsPerDay)
          const lastDelay = state.settings.schedule.at(-1)!.delaySeconds
          invoice.stages = state.settings.playbook.map((stage, index) => ({
            ...stage, state: 'sent', at: new Date(+at - (grace + lastDelay - state.settings.schedule[index].delaySeconds) * 1000).toISOString(),
          }))
          invoice.stage = invoice.stages.at(-1)!.label
          invoice.lastContactAt = invoice.stages.at(-1)!.at
          const noticeId = crypto.randomUUID()
          state.messages.push({
            id: noticeId, invoiceIds: [invoice.id], direction: 'outbound', sender: 'Accounts Receivable',
            subject: `Final notice: ${invoice.number}`, body: `Please arrange payment for ${invoice.number} or reply with an update.`,
            sentAt: invoice.lastContactAt!, sourceRef: `simulation/${noticeId}`, attachments: [],
          })
          state.activity.unshift(activityFor(crypto.randomUUID(), 'reminder_sent', invoice.lastContactAt!, 'agent', 'Final notice recorded in the simulation.', invoice))
        }
        state.cases.unshift(makeCase(invoice, scenario, at.toISOString(), message, crypto.randomUUID()))
        const type = { dispute: 'dispute_detected', payment_claim: 'payment_verification_requested', missed_promise: 'promise_missed', no_response: 'invoice_escalated' } as const
        this.event(state, type[scenario], 'agent', `Simulated ${reasons[scenario].label.toLowerCase()} sent to the review queue.`, invoice, { previousState, newState: invoice.status, reason: copy.rationale })
      }
      this.event(state, 'collection_paused', 'system', 'Reminders paused in the simulation.', invoice, { reason: copy.rationale })
      return invoice
    })
  }
}
