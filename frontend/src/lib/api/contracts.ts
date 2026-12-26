import type { DemoState } from '../../types/domain'
import type { RunRecord, Operations } from '../../types/domain'
import type { ActivityEvent, AgentSettings, AgentStatus, DemoScenario, EmailMessage, Invoice, ResolutionInput, ReviewCase, SettingsPatch } from '../../types/domain'

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface DataAdapter {
  readonly mode: 'mock' | 'live'
  readonly datasetLabel?: string
  demoState?(signal?: AbortSignal): Promise<DemoState>
  demoCommand?(path:string, body:object): Promise<unknown>
  runs?(signal?: AbortSignal): Promise<RunRecord[]>
  operations?(signal?: AbortSignal): Promise<Operations>
  invoices(signal?: AbortSignal): Promise<Invoice[]>
  invoice(id: string, signal?: AbortSignal): Promise<Invoice>
  activate?(id: string, input: { version: number; recipient?: string }): Promise<Invoice>
  messages(id: string, signal?: AbortSignal): Promise<EmailMessage[]>
  invoiceActivity(id: string, signal?: AbortSignal): Promise<ActivityEvent[]>
  cases(signal?: AbortSignal): Promise<ReviewCase[]>
  reviewCase(id: string, signal?: AbortSignal): Promise<ReviewCase>
  resolve(id: string, input: ResolutionInput): Promise<ReviewCase>
  activity(signal?: AbortSignal): Promise<ActivityEvent[]>
  settings(signal?: AbortSignal): Promise<AgentSettings>
  updateSettings(input: SettingsPatch): Promise<AgentSettings>
  agentStatus(signal?: AbortSignal): Promise<AgentStatus>
  startAgent(): Promise<AgentStatus>
  pauseAgent(): Promise<AgentStatus>
  simulate?(scenario: DemoScenario): Promise<Invoice>
  reset?(): Promise<void>
}
