import { FilterSelect } from '../ui/controls'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { useAdapter } from '../../app/adapter'
import type { DataAdapter } from '../../lib/api/contracts'
import { queries, refreshWorkspace } from '../../lib/query'
import type { Invoice } from '../../types/domain'
import { Button, ConfirmDialog } from '../ui/primitives'

export function CollectionActivation({ invoice, activate }: { invoice: Invoice; activate: NonNullable<DataAdapter['activate']> }) {
  const api = useAdapter()
  const cache = useQueryClient()
  const [open, setOpen] = useState(false)
  const [recipient, setRecipient] = useState('')
  const settings = useQuery({ ...queries(api).settings, enabled: open })
  const mutation = useMutation({
    mutationFn: () => activate(invoice.id, { version: invoice.version, recipient: recipient || undefined }),
    onSuccess: () => {
      setOpen(false)
      toast.success(`Collections scheduled for ${invoice.number}`)
      return refreshWorkspace(cache)
    },
    onError: () => { void cache.invalidateQueries({ queryKey: ['invoices', invoice.id] }) },
  })
  const real = settings.data?.emailMode === 'real'
  const canActivate = !!settings.data && (!real || settings.data.authorizedRecipients.includes(recipient))

  return <section className="invoice-activation">
    <Button variant="primary" onClick={() => { mutation.reset(); setRecipient(''); setOpen(true) }}>Activate collections</Button>
    <ConfirmDialog title={`Activate collections for ${invoice.number}?`}
      description="This schedules the configured reminder sequence for this invoice."
      open={open} onOpenChange={setOpen} busy={mutation.isPending}
      footer={<><Button onClick={() => setOpen(false)} disabled={mutation.isPending}>Cancel</Button>
        <Button variant="primary" onClick={() => mutation.mutate()} disabled={!canActivate || mutation.isPending}>
          {mutation.isPending ? 'Scheduling…' : 'Schedule collections'}
        </Button></>}>
      {settings.isPending && <p role="status">Loading delivery settings…</p>}
      {settings.isError && <p role="alert">{settings.error.message}</p>}
      {real && <label className="setting-field">
        <span>Authorized test recipient</span>
        <FilterSelect label="Authorized test recipient" value={recipient} onValueChange={selected => setRecipient(selected)}>
          <option value="">Choose a test inbox</option>
          {settings.data?.authorizedRecipients.map(address => <option key={address}>{address}</option>)}
        </FilterSelect>
      </label>}
      {real && settings.data?.authorizedRecipients.length === 0 && <p role="status">Configure a test recipient before scheduling real email.</p>}
      {settings.data?.emailMode === 'dry_run' && <p>Dry-run mode. Ledger will record the schedule without sending email.</p>}
      {mutation.isError && <p role="alert">{mutation.error.message}</p>}
    </ConfirmDialog>
  </section>
}
