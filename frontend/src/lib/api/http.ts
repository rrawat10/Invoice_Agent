import type { DemoState } from '../../types/domain'
import type { RunRecord, Operations } from '../../types/domain'
import type { ActivityEvent, AgentSettings, AgentStatus, EmailMessage, Invoice, ResolutionInput, ReviewCase, SettingsPatch } from '../../types/domain'
import { ApiError } from './contracts'
import type { DataAdapter } from './contracts'

export class HttpAdapter implements DataAdapter {
  readonly mode = 'live'
  private readonly base: string

  constructor(base = '/api', private readonly request: typeof fetch = (...args) => fetch(...args)) {
    this.base = base.replace(/\/+$/, '') || '/api'
  }

  private async send<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response
    try {
      response = await this.request(`${this.base}${path}`, {
        ...init,
        credentials: 'same-origin',
        headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
      })
    } catch (error) {
      if (init?.signal?.aborted) throw error
      throw new ApiError('Could not reach FastAPI. Check VITE_API_BASE_URL, the server, and CORS settings.', 0)
    }
    if (!response.ok) {
      const error: { detail?: unknown } | null = await response.json().catch(() => null)
      throw new ApiError(typeof error?.detail === 'string' ? error.detail : `The server returned HTTP ${response.status}. Check the FastAPI endpoint and your permissions.`, response.status)
    }
    try {
      return await response.json() as T
    } catch {
      throw new ApiError('The server returned an unexpected response. Check that VITE_API_BASE_URL points to the FastAPI API.', response.status)
    }
  }

  demoState = (signal?:AbortSignal) => this.send<DemoState>('/demo',{signal})
  demoCommand = (path:string, body:object) => this.send<unknown>('/demo/'+path,{method:'POST',body:JSON.stringify(body)})
  runs = (signal?: AbortSignal) => this.send<RunRecord[]>('/runs', { signal })
  operations = (signal?: AbortSignal) => this.send<Operations>('/operations', { signal })
  invoices = (signal?: AbortSignal) => this.send<Invoice[]>('/invoices', { signal })
  invoice = (id: string, signal?: AbortSignal) => this.send<Invoice>(`/invoices/${encodeURIComponent(id)}`, { signal })
  activate = (id: string, input: { version: number; recipient?: string }) => this.send<Invoice>(`/invoices/${encodeURIComponent(id)}/activate`, {
    method: 'POST', body: JSON.stringify(input),
  })
  messages = (id: string, signal?: AbortSignal) => this.send<EmailMessage[]>(`/invoices/${encodeURIComponent(id)}/messages`, { signal })
  invoiceActivity = (id: string, signal?: AbortSignal) => this.send<ActivityEvent[]>(`/invoices/${encodeURIComponent(id)}/activity`, { signal })
  cases = (signal?: AbortSignal) => this.send<ReviewCase[]>('/cases', { signal })
  reviewCase = (id: string, signal?: AbortSignal) => this.send<ReviewCase>(`/cases/${encodeURIComponent(id)}`, { signal })
  resolve = (id: string, input: ResolutionInput) => this.send<ReviewCase>(`/cases/${encodeURIComponent(id)}/resolve`, { method: 'POST', body: JSON.stringify(input) })
  activity = (signal?: AbortSignal) => this.send<ActivityEvent[]>('/activity', { signal })
  settings = (signal?: AbortSignal) => this.send<AgentSettings>('/settings', { signal })
  updateSettings = (input: SettingsPatch) => this.send<AgentSettings>('/settings', { method: 'PATCH', body: JSON.stringify(input) })
  agentStatus = (signal?: AbortSignal) => this.send<AgentStatus>('/agent/status', { signal })
  startAgent = () => this.send<AgentStatus>('/agent/start', { method: 'POST' })
  pauseAgent = () => this.send<AgentStatus>('/agent/pause', { method: 'POST' })
}
