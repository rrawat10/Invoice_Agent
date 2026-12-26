import type { RunRecord, Operations } from '../../types/domain'
import { QueryClient, queryOptions } from '@tanstack/react-query'
import type { DataAdapter } from '../api/contracts'
import { ApiError } from '../api/contracts'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 3_000, refetchInterval: 4_000, refetchIntervalInBackground: false,
      retry: (count, error) => count < 1 && (!(error instanceof ApiError) || error.status === 0 || error.status >= 500),
    },
  },
})

export const queries = (api: DataAdapter) => ({
  runs: queryOptions({ queryKey: ['runs'], queryFn: ({ signal }): Promise<RunRecord[]> => api.runs?.(signal) ?? Promise.resolve([]), refetchInterval: query => query.state.data?.some((run: RunRecord) => run.status === "started") ? 2000 : 6000 }),
  operations: queryOptions({ queryKey: ['operations'], queryFn: ({ signal }): Promise<Operations | null> => api.operations?.(signal) ?? Promise.resolve(null), refetchInterval: 15000 }),
  invoices: queryOptions({ queryKey: ['invoices'], queryFn: ({ signal }) => api.invoices(signal) }),
  invoice: (id: string) => queryOptions({ queryKey: ['invoices', id], queryFn: ({ signal }) => api.invoice(id, signal) }),
  messages: (id: string) => queryOptions({ queryKey: ['invoices', id, 'messages'], queryFn: ({ signal }) => api.messages(id, signal) }),
  invoiceActivity: (id: string) => queryOptions({ queryKey: ['invoices', id, 'activity'], queryFn: ({ signal }) => api.invoiceActivity(id, signal) }),
  cases: queryOptions({ queryKey: ['cases'], queryFn: ({ signal }) => api.cases(signal) }),
  reviewCase: (id: string) => queryOptions({ queryKey: ['cases', id], queryFn: ({ signal }) => api.reviewCase(id, signal) }),
  activity: queryOptions({ queryKey: ['activity'], queryFn: ({ signal }) => api.activity(signal) }),
  settings: queryOptions({ queryKey: ['settings'], queryFn: ({ signal }) => api.settings(signal) }),
  agent: queryOptions({ queryKey: ['agent'], queryFn: ({ signal }) => api.agentStatus(signal) }),
})

const stateRoots = new Set(['operations', 'runs', 'invoices', 'cases', 'activity', 'settings', 'agent'])
// A future SSE client can call this same invalidation boundary after committed operations.
export const refreshWorkspace = (client: QueryClient) => client.invalidateQueries({
  predicate: query => stateRoots.has(String(query.queryKey[0])),
})
