import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { AdapterContext } from '../app/adapter'
import { App } from '../App'
import { MockAdapter } from '../lib/api/mock'
import { HttpAdapter } from '../lib/api/http'
import type { DataAdapter } from '../lib/api/contracts'
import { ExternalTrace } from '../components/ui/primitives'

function renderPage(api: DataAdapter, path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<AdapterContext.Provider value={api}><QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></QueryClientProvider></AdapterContext.Provider>)
}

it('renders the register with editable search, status filtering and clear state', async () => {
  const user = userEvent.setup()
  renderPage(new MockAdapter(), '/invoices')
  const table = await screen.findByRole('table', { name: 'Invoices' })
  expect(within(table).getByRole('columnheader', { name: 'Original amount' })).toBeVisible()
  expect(within(table).getByRole('button', { name: 'INV-103' })).toBeVisible()
  expect(within(table).getByText('₹1,86,420', { selector: '.amount' })).toBeVisible()
  await user.type(screen.getByRole('searchbox', { name: 'Search invoices' }), 'northstar')
  expect(within(await screen.findByRole('table')).getByText('Disputed', { exact: true })).toBeVisible()
  await user.click(screen.getByLabelText('Invoice status'))
  await user.click(await screen.findByRole('option', {name:'Paid'}))
  expect(await screen.findByText('No matching invoices')).toBeVisible()
  await user.click(within(screen.getByRole('region', { name: 'Invoice records' })).getAllByRole('button', { name: 'Clear filters' })[0])
  expect(await screen.findByRole('table', { name: 'Invoices' })).toBeVisible()
})

it('shows a loading state and actionable API errors in live mode', async () => {
  let release!: () => void
  const loading = new Promise<void>(resolve => { release = resolve })
  const request = vi.fn<typeof fetch>().mockImplementation(async url => {
    await loading
    return new Response(JSON.stringify({ detail: `Unavailable: ${url}` }), { status: 503 })
  })
  renderPage(new HttpAdapter('/api', request), '/invoices')
  expect(await screen.findByRole('status', { name: 'Loading invoices' })).toBeVisible()
  release()
  expect(await screen.findByRole('alert')).toHaveTextContent('Unavailable: /api/invoices')
  expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  expect(screen.getByText('Live mode')).toBeVisible()
})

it('renders only safe HTTPS trace links', () => {
  const view = render(<ExternalTrace href="javascript:alert(1)" />)
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  view.rerender(<ExternalTrace href="https://example.test/project/trace/123" />)
  expect(screen.getByRole('link', { name: 'View execution trace' })).toHaveAttribute('rel', 'noopener noreferrer')
})
