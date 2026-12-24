import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRightIcon as ArrowRight, SpinnerIcon as LoaderCircle } from '@phosphor-icons/react'
import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { useAdapter } from '../../app/adapter'
import { ApiError } from '../../lib/api/contracts'
import { allowedDecisions, decisions } from '../../lib/formatting'
import { refreshWorkspace } from '../../lib/query'
import type { CaseResolution, ReviewCase } from '../../types/domain'
import { Button, ConfirmDialog } from '../ui/primitives'

export function CaseResolutionForm({ item, onResolved }: { item: ReviewCase; onResolved: () => void }) {
  const api = useAdapter()
  const client = useQueryClient()
  const [selection, setSelection] = useState<{ action: CaseResolution; version: number } | null>(null)
  const activeSubmission = useRef(false)
  const action = selection?.action
  const [error, setError] = useState('')
  const schema = z.object({ note: z.string().trim().max(1000, 'Keep the note within 1,000 characters.').refine(value => !action || !decisions[action].note || !!value, 'Enter a resolution note.') })
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { note: '' } })
  const mutation = useMutation({
    mutationFn: ({ action, note, version }: { action: CaseResolution; note: string; version: number }) => api.resolve(item.id, { action, note, version }),
    onSettled: () => { activeSubmission.current = false },
    onSuccess: async () => {
      await refreshWorkspace(client)
      toast.success('Decision recorded', { description: 'The invoice and activity history have been updated.' })
      setSelection(null)
      onResolved()
    },
    onError: async (failure: Error) => {
      if (failure instanceof ApiError && failure.status === 409) {
        setSelection(null)
        await refreshWorkspace(client)
        toast.error('Case changed', { description: 'Review the latest state before trying again.' })
      } else setError(failure.message)
    },
  })

  const validActions = allowedDecisions[item.reason].filter(value => item.allowedActions.includes(value))
  if (!validActions.length) return <p className="muted">There are no available decisions for this case.</p>
  const selected = action ? decisions[action] : null

  return <>
    <div className="case-actions">
      {validActions.map((value, index) => <Button key={value} variant={index === 0 ? 'primary' : 'outline'} className={value === 'close_invoice' ? 'button-destructive-subtle' : undefined} onClick={() => { form.reset(); setError(''); setSelection({ action: value, version: item.version }) }} disabled={mutation.isPending}>
        {decisions[value].label}{index === 0 && <ArrowRight size={15} aria-hidden="true" />}
      </Button>)}
    </div>
    <ConfirmDialog open={!!selected} onOpenChange={open => { if (!open) setSelection(null) }} busy={mutation.isPending} title={selected?.label ?? 'Confirm decision'} description={selected?.description ?? ''}>
      <form onSubmit={event => void form.handleSubmit(({ note }) => {
        if (!selection || activeSubmission.current) return
        activeSubmission.current = true
        mutation.mutate({ ...selection, note })
      })(event)}>
        <label className="form-label" htmlFor="resolution-note">Resolution note {selected?.note ? '(required)' : '(optional)'}</label>
        <textarea id="resolution-note" rows={3} maxLength={1000} aria-invalid={!!form.formState.errors.note} aria-describedby={form.formState.errors.note ? 'resolution-note-error' : undefined} {...form.register('note')} />
        {form.formState.errors.note && <p className="field-error" id="resolution-note-error" role="alert">{form.formState.errors.note.message}</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-footer"><Button onClick={() => setSelection(null)} disabled={mutation.isPending}>Cancel</Button><Button type="submit" variant={action === 'close_invoice' ? 'danger' : 'primary'} disabled={mutation.isPending}>
          {mutation.isPending && <LoaderCircle className="animate-spin" size={14} />} {mutation.isPending ? 'Recording…' : 'Confirm decision'}
        </Button></div>
      </form>
    </ConfirmDialog>
  </>
}
