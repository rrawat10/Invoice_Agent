import { ScenarioWorkspace } from './ScenarioWorkspace'
import { FilterSelect } from '../../components/ui/controls'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowCounterClockwiseIcon, ClockIcon, PauseIcon, PlayIcon } from '@phosphor-icons/react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useForm, useWatch } from 'react-hook-form'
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

function SettingsSection({ id, title, description, children }: {
  id: string; title: string; description?: string; children: ReactNode
}) {
  return <section className="settings-section" id={id} aria-labelledby={`${id}-title`}>
    <div className="settings-intro"><h2 id={`${id}-title`}>{title}</h2>{description && <p>{description}</p>}</div>
    <div className="settings-content">{children}</div>
  </section>
}

function TimingSettings({ settings }: { settings: AgentSettings }) {
  const api = useAdapter()
  const client = useQueryClient()
  const form = useForm({ resolver: zodResolver(timingSchema), defaultValues: {
    timing: settings.timing, secondsPerDay: settings.secondsPerDay, graceDays: settings.graceDays,
  } })
  const timing = useWatch({control:form.control, name:"timing"})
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
  return <SettingsSection id="schedule" title="Collection playbook" description="Review the reminder sequence and adjust its timing.">
    <ol className="schedule-grid">
      {settings.playbook.map(stage => {
        const delay = settings.schedule.find(item => item.id === stage.id)
        return <li key={stage.id}><span>Day {stage.day}</span><strong>{stage.label}</strong><small><ClockIcon size={13} aria-hidden="true" /> {delay ? interval(delay.delaySeconds) : 'Unavailable'}</small></li>
      })}
    </ol>
    <h3 className="timing-heading">Timing configuration</h3>
    <form className="timing-form" onSubmit={form.handleSubmit(input => { if (!mutation.isPending) mutation.mutate(input) })}>
      <label>Timing mode<FilterSelect label="Timing mode" value={timing} onValueChange={value => form.setValue('timing', value as 'real' | 'demo', { shouldDirty: true })} disabled={!settings.canEdit || mutation.isPending}><option value="demo">Accelerated demo</option><option value="real">Real timing (24h per day)</option></FilterSelect></label>
      <label>Seconds per demo day<input type="number" min="5" max="3600" step="1" {...form.register('secondsPerDay', { valueAsNumber: true })} disabled={!settings.canEdit || mutation.isPending} />
        {form.formState.errors.secondsPerDay && <small className="field-error">Enter a whole number from 5 to 3,600.</small>}</label>
      <label>Final response grace (days)<input type="number" min="1" max="30" step="1" {...form.register('graceDays', { valueAsNumber: true })} disabled={!settings.canEdit || mutation.isPending} />
        {form.formState.errors.graceDays && <small className="field-error">Enter a whole number from 1 to 30.</small>}</label>
      <div className="timing-footer"><span>Current grace period <strong>{interval(settings.graceDays * (settings.timing === 'real' ? 86400 : settings.secondsPerDay))}</strong></span>
        {settings.canEdit && <Button variant="primary" type="submit" disabled={mutation.isPending || !form.formState.isDirty}>{mutation.isPending ? 'Saving…' : 'Save timing'}</Button>}</div>
      {mutation.error && <p className="field-error full-row" role="alert">{mutation.error.message}</p>}
    </form>
  </SettingsSection>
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
  const operations = useQuery(queries(api).operations)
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

  const showScenarios = mock && !!api.simulate
  return <div className="page-shell settings-page">
    <PageHeader title="Settings" />
    <div className="settings-workspace">
      <nav className="settings-index" aria-label="Settings sections">
        {settings.data?.demo?<a href="#scenario-workspace">Scenarios</a>:<a href="#agent">Agent controls</a>}<a href="#mailbox">Mailbox integration</a><a href="#schedule">Collection playbook</a><a href="#safety">Safety controls</a>
        {showScenarios && <a href="#demo">Demo environment</a>}
      </nav>
      <div className="settings-sections">
        {settings.data?.demo ? <ScenarioWorkspace /> : <>
        <SettingsSection id="agent" title="Agent controls" description="Start or pause collections processing.">
          {agent.isError ? <ErrorState error={agent.error} retry={agent.refetch} /> : agent.isPending ? <TableSkeleton label="Loading agent status" /> : <div className="setting-line">
            <div><strong>Processing</strong><AgentStatusIndicator status={agent.data} mock={mock} /></div>
            {agent.data.canStart && <Button disabled={operation.isPending} onClick={() => mock ? operation.mutate('start') : setConfirm('start')}><PlayIcon size={16} aria-hidden="true" />{mock ? 'Enable simulator' : 'Start agent'}</Button>}
            {agent.data.canPause && <Button disabled={operation.isPending} onClick={() => operation.mutate('pause')}><PauseIcon size={16} aria-hidden="true" />{mock ? 'Pause simulator' : 'Pause agent'}</Button>}
          </div>}
        </SettingsSection>
</>}
        {operations.data && <SettingsSection id="runtime" title="Processing status" description="Mailbox processing and model availability.">
          <dl className="operational-fields">
          <div><dt>Primary model</dt><dd>{operations.data.model}</dd></div>
          <div><dt>Retry model</dt><dd>{operations.data.fallback || 'None configured'}</dd></div>
          <div><dt>Last heartbeat</dt><dd>{operations.data.heartbeat ? new Date(operations.data.heartbeat).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'Unknown'}</dd></div>
          <div><dt>Due jobs</dt><dd>{operations.data.due}</dd></div>
          <div><dt>Delivery issues</dt><dd>{operations.data.deliveryIssues}</dd></div>
          </dl>
        </SettingsSection>}
        <SettingsSection id="mailbox" title="Mailbox integration" description="Connection and sync status from the service.">
          {agent.isError ? <p className="muted">Mailbox status is unavailable.</p> : agent.isPending ? <TableSkeleton label="Loading mailbox status" /> : <dl className="operational-fields">
            <div><dt>Gmail connection</dt><dd><Badge dot tone={agent.data.mailbox === 'connected' ? 'green' : agent.data.mailbox === 'error' ? 'red' : 'neutral'}>{agent.data.mailbox === 'connected' ? 'Connected' : agent.data.mailbox === 'error' ? 'Connection error' : 'Disconnected'}</Badge></dd></div>
            <div><dt>Last successful sync</dt><dd>{agent.data.lastSyncAt ? stamp(agent.data.lastSyncAt) : 'No successful sync'}</dd></div>
          </dl>}
        </SettingsSection>
        {settings.isError ? <SettingsSection id="schedule" title="Collection playbook"><ErrorState error={settings.error} retry={settings.refetch} /></SettingsSection>
          : settings.isPending ? <SettingsSection id="schedule" title="Collection playbook"><TableSkeleton label="Loading playbook" /></SettingsSection>
          : <TimingSettings key={settings.data.version} settings={settings.data} />}
        <SettingsSection id="safety" title="Safety controls" description="Only authorized inboxes can receive reminders.">
          <dl className="operational-fields">
            <div><dt>Email delivery</dt><dd>{settings.data ? settings.data.emailMode === 'real' ? 'Real email' : 'Dry run' : 'Unavailable'}</dd></div>
            <div><dt>Authorized recipients</dt><dd>{settings.data ? settings.data.authorizedRecipients.join(', ') || 'None configured' : 'Unavailable'}</dd></div>
          </dl>
        </SettingsSection>
        {showScenarios && <SettingsSection id="demo" title="Demo environment" description={api.datasetLabel}>
          <div className="demo-heading"><h3>Demo scenarios</h3><DataNotice>Scenarios update local records without sending email or calling a model.</DataNotice></div>
          <div className="scenario-controls">
            <label>Scenario<FilterSelect label="Scenario" value={scenario} onValueChange={selected => setScenario(selected as DemoScenario)}>
              {scenarioOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </FilterSelect></label>
            <Button variant="primary" disabled={operation.isPending || agent.data?.processing === 'paused'} onClick={() => operation.mutate('simulate')}><PlayIcon size={15} aria-hidden="true" />{operation.isPending && operation.variables === 'simulate' ? 'Running…' : 'Run scenario'}</Button>
          </div>
          {agent.data?.processing === 'paused' && <p className="muted">Enable the simulator to run another scenario.</p>}
          {simulatedId && <Link className="text-link" to={`/invoices?invoice=${encodeURIComponent(simulatedId)}`}>View simulated invoice {simulatedId}</Link>}
          {api.reset && <div className="setting-line reset-setting"><div><strong>Reset demo data</strong><p className="muted">Restore the initial invoices, decisions and timing.</p></div>
            <Button className="button-destructive-subtle" disabled={operation.isPending} onClick={() => setConfirm('reset')}><ArrowCounterClockwiseIcon size={15} aria-hidden="true" />Reset demo data</Button></div>}
        </SettingsSection>}
        {operation.error && !confirm && <p className="field-error" role="alert">{operation.error.message}</p>}
      </div>
    </div>
    <ConfirmDialog open={!!confirm} onOpenChange={open => { if (!open) setConfirm(null) }} busy={operation.isPending}
      title={confirm === 'reset' ? 'Reset demo data?' : 'Start the collection agent?'}
      description={confirm === 'reset' ? 'This restores the initial dataset and removes local decisions, activity and timing changes.' : 'This requests that FastAPI start processing authorized collections using the configured delivery mode.'}
      footer={<><Button disabled={operation.isPending} onClick={() => setConfirm(null)}>Cancel</Button><Button variant={confirm === 'reset' ? 'danger' : 'primary'} disabled={operation.isPending} onClick={() => { if (confirm) operation.mutate(confirm) }}>{operation.isPending ? 'Processing…' : confirm === 'reset' ? 'Reset demo data' : 'Start agent'}</Button></>}>
      {operation.error && <p className="field-error" role="alert">{operation.error.message}</p>}
    </ConfirmDialog>
  </div>
}
