import { HttpAdapter } from '../lib/api/http'
import { MockAdapter } from '../lib/api/mock'
import type { Dataset } from '../fixtures/seed'

export async function configureAdapter() {
  const mode = import.meta.env.VITE_DATA_MODE ?? 'mock'
  if (mode === 'live') return new HttpAdapter(import.meta.env.VITE_API_BASE_URL)
  if (mode !== 'mock') throw new Error('Set VITE_DATA_MODE to mock or live.')
  if (import.meta.env.VITE_MOCK_DATASET === 'assignment') {
    if (!import.meta.env.DEV) throw new Error('The private assignment dataset is available in local development only.')
    const response = await fetch('/__ledger_assignment')
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('Local dataset unavailable. Run npm run import:assignment and restart Vite in local assignment mode.')
    }
    return new MockAdapter(await response.json() as Dataset, localStorage, true)
  }
  return new MockAdapter()
}
