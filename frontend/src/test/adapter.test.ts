import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../lib/api/contracts'
import { HttpAdapter } from '../lib/api/http'
import { MockAdapter } from '../lib/api/mock'
import { allowedDecisions, invoiceStatuses, money } from '../lib/formatting'
import type { DemoScenario } from '../types/domain'

describe('finance formatting and decision permissions', () => {
  it('formats INR in Indian groups and keeps distinct statuses', () => {
    expect(money(9_888_360)).toBe('₹98,88,360')
    expect(money(250.75)).toBe('₹250.75')
    expect(invoiceStatuses.closed.label).toBe('Closed')
    expect(invoiceStatuses.awaiting_payment.label).toBe('Awaiting payment confirmation')
    expect(invoiceStatuses.paid.tone).toBe('green')
  })

  it('limits decisions by reason and rejects invalid operations', async () => {
    const api = new MockAdapter()
    expect(allowedDecisions.dispute).toEqual(['resolve_dispute', 'close_invoice'])
    expect(allowedDecisions.payment_claim).toEqual(['confirm_payment', 'payment_not_received'])
    expect(allowedDecisions.no_response).toEqual(['resume_collection', 'close_invoice'])
    expect(allowedDecisions.missed_promise).toEqual(['resume_collection', 'close_invoice'])
    await expect(api.resolve('case-INV-103', { action: 'confirm_payment', version: 1, note: '' })).rejects.toMatchObject({ status: 422 })
  })
})

describe('mock financial state', () => {
  it('seeds 43 invoices and preserves the outstanding amount for a payment claim', async () => {
    const api = new MockAdapter()
    const invoices = await api.invoices()
    expect(invoices).toHaveLength(43)
    expect(invoices.reduce((sum, invoice) => sum + invoice.outstandingAmount, 0)).toBe(9_888_360)
    const invoice = await api.invoice('INV-104')
    expect(invoice.outstandingAmount).toEqual(invoice.originalAmount)
    expect(invoice.status).toBe('awaiting_payment')
  })

  it('resumes a dispute, updates the count and records activity across reloads', async () => {
    const api = new MockAdapter()
    await api.resolve('case-INV-103', { action: 'resolve_dispute', note: 'Credit note agreed', version: 1 })
    const reloaded = new MockAdapter()
    const invoice = await reloaded.invoice('INV-103')
    expect(invoice.status).toBe('chasing')
    expect(invoice.outstandingAmount).toBe(invoice.originalAmount)
    expect(invoice.nextAction?.label).toBe('Reminder')
    expect((await reloaded.cases()).filter(item => item.status === 'open')).toHaveLength(7)
    expect(await reloaded.invoiceActivity('INV-103')).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'decision_recorded', reason: 'Credit note agreed', previousState: 'disputed', newState: 'chasing' })]))
    await expect(api.resolve('case-INV-103', { action: 'close_invoice', note: 'Stale decision', version: 1 })).rejects.toMatchObject({ status: 409 })
  })

  it('confirms claimed payment and cancels future reminders', async () => {
    const api = new MockAdapter()
    await api.resolve('case-INV-104', { action: 'confirm_payment', note: '', version: 1 })
    expect(await api.invoice('INV-104')).toMatchObject({ status: 'paid', outstandingAmount: 0, originalAmount: 324780, nextAction: null })
    expect((await api.invoice('INV-104')).stages.at(-1)?.state).toBe('cancelled')
    expect((await api.activity()).some(event => event.type === 'payment_confirmed')).toBe(true)
  })

  it('preserves the balance when payment was not received', async () => {
    const api = new MockAdapter()
    await api.resolve('case-INV-104', { action: 'payment_not_received', note: '', version: 1 })
    expect(await api.invoice('INV-104')).toMatchObject({ status: 'chasing', outstandingAmount: 324780 })
  })

  it.each(['INV-107', 'INV-118'])('resumes collection after a missed promise or silence for %s', async id => {
    const api = new MockAdapter()
    await api.resolve(`case-${id}`, { action: 'resume_collection', note: '', version: 1 })
    expect(await api.invoice(id)).toMatchObject({ status: 'chasing', nextAction: { label: 'Reminder' } })
  })

  it('requires a closing note and keeps closing distinct from payment', async () => {
    const api = new MockAdapter()
    await expect(api.resolve('case-INV-118', { action: 'close_invoice', note: '  ', version: 1 })).rejects.toMatchObject({ status: 422 })
    await api.resolve('case-INV-118', { action: 'close_invoice', note: 'Account written off.', version: 1 })
    expect(await api.invoice('INV-118')).toMatchObject({ status: 'closed', outstandingAmount: 0 })
    expect(await api.reviewCase('case-INV-118')).toMatchObject({ resolution: { note: 'Account written off.' } })
    expect((await api.invoiceActivity('INV-118')).some(event => event.type === 'payment_confirmed')).toBe(false)
  })

  it.each(['dispute', 'payment_claim', 'promise', 'missed_promise', 'no_response'] as DemoScenario[])('runs the %s scenario and restores the initial state', async scenario => {
    const api = new MockAdapter()
    const invoice = await api.simulate(scenario)
    if (scenario === 'promise') {
      expect(invoice.paymentPromise?.state).toBe('active')
      expect(invoice.status).toBe('promised')
    } else {
      expect((await api.cases()).filter(item => item.status === 'open')).toHaveLength(9)
    }
    expect(invoice.nextAction).toBeNull()
    await api.reset()
    expect((await new MockAdapter().cases()).filter(item => item.status === 'open')).toHaveLength(8)
  })

  it('links the same inbound message to both invoices', async () => {
    const api = new MockAdapter()
    const first = (await api.messages('INV-109')).find(message => message.direction === 'inbound')
    const second = (await api.messages('INV-110')).find(message => message.direction === 'inbound')
    expect(first?.invoiceIds).toEqual(['INV-109', 'INV-110'])
    expect(first).toEqual(second)
  })
})

describe('live adapter', () => {
  it('uses configured routes and exposes failure without demo data', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ detail: 'Mailbox service unavailable' }), { status: 503 }))
    const adapter = new HttpAdapter('https://example.test/api/', request)
    await expect(adapter.invoices()).rejects.toMatchObject({ status: 503, message: 'Mailbox service unavailable' })
    expect(request).toHaveBeenCalledWith('https://example.test/api/invoices', expect.objectContaining({ credentials: 'same-origin' }))
    expect('simulate' in adapter).toBe(false)
  })

  it('explains network errors and non-API responses', async () => {
    const disconnected = new HttpAdapter('/api', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Network error')))
    await expect(disconnected.cases()).rejects.toThrow(/VITE_API_BASE_URL/)
    const html = new HttpAdapter('/api', vi.fn<typeof fetch>().mockResolvedValue(new Response('<!doctype html>')))
    await expect(html.cases()).rejects.toBeInstanceOf(ApiError)
  })
})
