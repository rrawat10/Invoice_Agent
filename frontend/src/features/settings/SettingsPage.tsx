import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock, FlaskConical, Mail, Play, RotateCcw, Timer } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { useAdapter } from '../../app/adapter'
import { AgentStatusIndicator, DataNotice, PageHeader } from '../../components/layout/AppLayout'
import { Badge, Button, ConfirmDialog, ErrorState, TableSkeleton } from '../../components/ui/primitives'
import { ApiError } from '../../lib/api/contracts'
import { interval, stamp } from '../../lib/formatting'
import { queries, refreshWorkspace } from '../../lib/query'
import type { AgentSettings, DemoScenario } from '../../types/domain'

const timingSchema = z.object({
  timing: z.enum(['demo', 'real']),
  secondsPerDay: z.number().int().min(5).max(3600),
  graceDays: z.number().int().min(1).max(30),
})

function TimingSettings({ settings }: { settings: AgentSettings }) {
  const api = useAdapter()
  const client = useQueryClient()
  const form = useForm({ resolver: zodResolver(timingSchema), defaultValues: {
    timing: settings.timing, secondsPerDay: settings.secondsPerDay, graceDays: settings.graceDays,
  } })
  const mutation = useMutation({
    mutationFn: (input: z.infer<typeof timingSchema>) => api.updateSettings({ ...input, version: settings.version }),
    onSuccess: async () => { await refreshWorkspace(client); toast.success('Collection timing saved') },
    onError: async (error: Error) => {
      if (error instanceof ApiError && error.status === 409) {
        await refreshWorkspace(client)
        toast.error('Settings changed', { description: 'The latest timing has been loaded.' })
      }
    },
  })
  return <section className="surface settings-card">
    <div className="settings-title"><span className="settings-icon"><Timer size={19} /></span><div><h2>Collection playbook</h2><p>Reminder timing and final response grace period.</p></div></div>
    <ol className="schedule-grid">
      {settings.playbook.map(stage => {
        const delay = settings.schedule.find(item => item.id === stage.id)
        return <li key={stage.id}><span>Day {stage.day}</span><strong>{stage.label}</strong><small><Clock size={13} /> {delay ? interval(delay.delaySeconds) : 'Unavailable'}</small></li>
      })}
    </ol>
    <form className="timing-form" onSubmit={form.handleSubmit(input => { if (!mutation.isPending) mutation.mutate(input) })}>
      <label>Timing mode<select {...form.register('timing')} disabled={!settings.canEdit || mutation.isPending}><option value="demo">Accelerated demo</option><option value="real">Real timing (24h per day)</option></select></label>
      <label>Seconds per demo day<input type="number" min="5" max="3600" step="1" {...form.register('secondsPerDay', { valueAsNumber: true })} disabled={!settings.canEdit || mutation.isPending} />
        {form.formState.errors.secondsPerDay && <small className="field-error">Enter a whole number from 5 to 3,600.</small>}</label>
      <label>Final response grace (days)<input type="number" min="1" max="30" step="1" {...form.register('graceDays', { valueAsNumber: true })} disabled={!settings.canEdit || mutation.isPending} />
        {form.formState.errors.graceDays && <small className="field-error">Enter a whole number from 1 to 30.</small>}</label>
      <div className="timing-footer"><span>Current grace period <strong>{interval(settings.graceDays * (settings.timing === 'real' ? 86400 : settings.secondsPerDay))}</strong></span>
        {settings.canEdit && <Button variant="primary" type="submit" disabled={mutation.isPending || !form.formState.isDirty}>{mutation.isPending ? 'Saving…' : 'Save timing'}</Button>}</div>
      {mutation.error && <p className="field-error full-row" role="alert">{mutation.error.message}</p>}
    </form>
  </section>
}

const scenarioOptions: [DemoScenario, string][] = [
  ['dispute', 'Customer disputes an invoice'],
  ['payment_claim', 'Customer claims payment'],
  ['promise', 'Customer promises to pay'],
  ['missed_promise', 'Payment promise expires'],
  ['no_response', 'No reply after final notice'],
]

export function SettingsPage() {
  const api = useAdapter()
  const client = useQueryClient()
  const settings = useQuery(queries(api).settings)
  const agent = useQuery(queries(api).agent)
  const [scenario, setScenario] = useState<DemoScenario>('dispute')
  const [confirm, setConfirm] = useState<'reset' | 'start' | null>(null)
  const [simulatedId, setSimulatedId] = useState<string | null>(null)
  const mock = api.mode === 'mock'
  const operation = useMutation({
    mutationFn: async (action: 'reset' | 'start' | 'pause' | 'simulate') => {
      if (action === 'reset' && api.reset) { await api.reset(); return { message: 'Demo data reset', invoice: null } }
      if (action === 'simulate' && api.simulate) { const invoice = await api.simulate(scenario); return { message: `Scenario recorded for ${invoice.number}`, invoice } }
      if (action === 'reset' || action === 'simulate') throw new Error('This action is only available in demo mode.')
      if (action === 'start') await api.startAgent()
      else await api.pauseAgent()
      return { message: action === 'start' ? (mock ? 'Demo simulator enabled' : 'Agent start requested') : (mock ? 'Demo simulator paused' : 'Agent pause requested'), invoice: null }
    },
    onSuccess: async ({ message, invoice }, action) => {
      await refreshWorkspace(client)
      if (invoice) setSimulatedId(invoice.id)
      if (action === 'reset') setSimulatedId(null)
      setConfirm(null)
      toast.success(message)
    },
    onError: async (error: Error) => {
      if (error instanceof ApiError && error.status === 409) await refreshWorkspace(client)
      toast.error(error.message)
    },
  })

  return <div className="page-shell settings-page">
    <PageHeader title="Settings" description="Manage collection timing, agent controls and the demo environment." />
    <div className="settings-layout">
      <section className="surface settings-card operational-card">
        <div className="settings-title"><span className="settings-icon"><Mail size={19} /></span><div><h2>Agent and mailbox</h2><p>Current processing and email delivery state.</p></div></div>
        {agent.isError ? <ErrorState error={agent.error} retry={agent.refetch} /> : agent.isPending ? <TableSkeleton label="Loading agent status" /> : <>
          <dl className="operational-fields">
            <div><dt>Processing</dt><dd><AgentStatusIndicator status={agent.data} mock={mock} /></dd></div>
            <div><dt>Gmail connection</dt><dd><Badge dot tone={agent.data.mailbox === 'connected' ? 'green' : agent.data.mailbox === 'error' ? 'red' : 'neutral'}>{agent.data.mailbox === 'connected' ? 'Connected' : agent.data.mailbox === 'error' ? 'Connection error' : 'Disconnected'}</Badge></dd></div>
            <div><dt>Last successful sync</dt><dd>{agent.data.lastSyncAt ? stamp(agent.data.lastSyncAt) : 'No successful sync'}</dd></div>
            <div><dt>Email mode</dt><dd>{settings.data ? settings.data.emailMode === 'real' ? 'Real email' : 'Dry run' : 'Unavailable'}</dd></div>
            <div><dt>Authorized recipients</dt><dd>{settings.data ? settings.data.authorizedRecipients.join(', ') || 'None configured' : 'Unavailable'}</dd></div>
          </dl>
          {(agent.data.canStart || agent.data.canPause) && <div className="settings-actions">
            {agent.data.canStart && <Button disabled={operation.isPending} onClick={() => mock ? operation.mutate('start') : setConfirm('start')}><Play size={16} />{mock ? 'Enable simulator' : 'Start agent'}</Button>}
            {agent.data.canPause && <Button disabled={operation.isPending} onClick={() => operation.mutate('pause')}>{mock ? 'Pause simulator' : 'Pause agent'}</Button>}
          </div>}
        </>}
      </section>
      {settings.isError ? <section className="surface"><ErrorState error={settings.error} retry={settings.refetch} /></section>
        : settings.isPending ? <section className="surface"><TableSkeleton label="Loading playbook" /></section>
        : <TimingSettings key={settings.data.version} settings={settings.data} />}
      {mock && api.simulate && <section className="surface settings-card demo-card">
        <div className="settings-title"><span className="settings-icon"><FlaskConical size={19} /></span><div><h2>Demo scenarios</h2><p>{api.datasetLabel} · deterministic simulation</p></div></div>
        <DataNotice>Scenarios update local records only. No real emails are sent and no model is called.</DataNotice>
        <div className="scenario-controls">
          <label>Scenario<select aria-label="Scenario" value={scenario} onChange={event => setScenario(event.target.value as DemoScenario)}>
            {scenarioOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <Button variant="primary" disabled={operation.isPending || agent.data?.processing === 'paused'} onClick={() => operation.mutate('simulate')}><Play size={15} />{operation.isPending && operation.variables === 'simulate' ? 'Running…' : 'Run scenario'}</Button>
          {api.reset && <Button disabled={operation.isPending} onClick={() => setConfirm('reset')}><RotateCcw size={15} />Reset demo data</Button>}
        </div>
        {agent.data?.processing === 'paused' && <p className="muted">Enable the simulator to run another scenario.</p>}
        {simulatedId && <Link className="text-link" to={`/invoices?invoice=${encodeURIComponent(simulatedId)}`}>View simulated invoice {simulatedId}</Link>}
      </section>}
      {operation.error && !confirm && <p className="field-error" role="alert">{operation.error.message}</p>}
    </div>
    <ConfirmDialog open={!!confirm} onOpenChange={open => { if (!open) setConfirm(null) }} busy={operation.isPending}
      title={confirm === 'reset' ? 'Reset demo data?' : 'Start the collection agent?'}
      description={confirm === 'reset' ? 'This restores the initial dataset and removes local decisions, activity and timing changes.' : 'This requests that FastAPI start processing authorized collections using the configured delivery mode.'}
      footer={<><Button disabled={operation.isPending} onClick={() => setConfirm(null)}>Cancel</Button><Button variant={confirm === 'reset' ? 'danger' : 'primary'} disabled={operation.isPending} onClick={() => { if (confirm) operation.mutate(confirm) }}>{operation.isPending ? 'Processing…' : confirm === 'reset' ? 'Reset demo data' : 'Start agent'}</Button></>}>
      {operation.error && <p className="field-error" role="alert">{operation.error.message}</p>}
    </ConfirmDialog>
  </div>
}
