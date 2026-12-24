import * as Dialog from '@radix-ui/react-dialog'
import { ArrowElbowDownLeftIcon, MagnifyingGlassIcon, ReceiptIcon, XIcon } from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAdapter } from '../../app/adapter'
import { money } from '../../lib/formatting'
import { queries } from '../../lib/query'
import { Button } from '../ui/primitives'

export function RecordSearch() {
  const api = useAdapter()
  const navigate = useNavigate()
  const openingRecord = useRef(false)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const invoices = useQuery({ ...queries(api).invoices, enabled: open })
  const phrase = text.trim().toLowerCase()
  const results = (invoices.data ?? []).filter(invoice =>
    invoice.number.toLowerCase().includes(phrase) || invoice.customer.name.toLowerCase().includes(phrase),
  ).slice(0, 8)
  const active = Math.min(index, Math.max(0, results.length - 1))
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

  function toggle(value: boolean) {
    setOpen(value)
    if (value) { setText(''); setIndex(0) }
  }

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || event.altKey) return
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return
      event.preventDefault()
      toggle(true)
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [])

  function select(id: string) {
    openingRecord.current = true
    setOpen(false)
    void navigate(`/invoices?invoice=${encodeURIComponent(id)}`)
  }

  return <Dialog.Root open={open} onOpenChange={toggle}>
    <Dialog.Trigger asChild>
      <Button className="record-search-trigger" variant="ghost" aria-label="Find an invoice" aria-keyshortcuts="Control+k Meta+k" title="Find an invoice">
        <MagnifyingGlassIcon size={17} aria-hidden="true" /><span>Find an invoice</span><kbd>{isMac ? '⌘ K' : 'Ctrl K'}</kbd>
      </Button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="command-dialog" onCloseAutoFocus={event => {
        if (!openingRecord.current) return
        openingRecord.current = false
        event.preventDefault()
      }}>
        <Dialog.Title className="sr-only">Find an invoice</Dialog.Title>
        <Dialog.Description className="sr-only">Search invoice numbers and customers.</Dialog.Description>
        <div className="command-input">
          <MagnifyingGlassIcon size={19} aria-hidden="true" />
          <input role="combobox" aria-label="Find invoice or customer" placeholder="Search invoice number or customer"
            aria-autocomplete="list" aria-expanded={results.length > 0} aria-controls="invoice-search-results"
            aria-activedescendant={results[active] ? `record-option-${active}` : undefined}
            value={text} onChange={event => { setText(event.target.value); setIndex(0) }}
            onKeyDown={event => {
              if (!results.length) return
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                setIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
              } else if (event.key === 'Enter') {
                event.preventDefault()
                select(results[active].id)
              }
            }} />
          <Dialog.Close asChild><Button size="icon" variant="ghost" aria-label="Close invoice search"><XIcon size={16} /></Button></Dialog.Close>
        </div>
        {invoices.isPending && <p className="command-message" role="status">Looking up invoices…</p>}
        {invoices.isError && <p className="command-message" role="alert">Invoices couldn’t be loaded. <Button size="small" onClick={() => void invoices.refetch()}>Retry</Button></p>}
        {!invoices.isPending && !invoices.isError && !results.length && <p className="command-message" role="status">No invoices match your search.</p>}
        <ul id="invoice-search-results" className="command-results" aria-label="Matching invoices" role="listbox">
          {results.map((invoice, resultIndex) => <li key={invoice.id} id={`record-option-${resultIndex}`} role="option"
            aria-selected={active === resultIndex} onMouseMove={() => setIndex(resultIndex)} onClick={() => select(invoice.id)}>
              <ReceiptIcon size={18} aria-hidden="true" />
              <span><strong>{invoice.number}</strong><small>{invoice.customer.name}</small></span>
              <span className="amount">{money(invoice.outstandingAmount)}</span>
            </li>)}
        </ul>
        {results.length > 0 && <div className="command-footer"><span>↑ ↓ to move</span><span><ArrowElbowDownLeftIcon size={14} aria-hidden="true" /> Enter to open</span></div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
