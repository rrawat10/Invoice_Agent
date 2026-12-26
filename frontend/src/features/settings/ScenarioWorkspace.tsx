import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { useAdapter } from '../../app/adapter'
import { queries } from '../../lib/query'
import { money, stamp } from '../../lib/formatting'
import { FilterSelect } from '../../components/ui/controls'
import { Button, ErrorState } from '../../components/ui/primitives'
import type { DemoState } from '../../types/domain'

export function ScenarioWorkspace(){
  const api=useAdapter()
  const cache=useQueryClient()
  const status=useQuery({ queryKey:['demo'], queryFn:({signal})=>api.demoState!(signal),refetchInterval:3500 })
  const agent=useQuery(queries(api).agent)
  const [selection,choose]=useState('')
  const [day,setDay]=useState('60')
  const [body,setBody]=useState<string|null>(null)
  const mutation=useMutation({
    mutationFn:({path,payload}:{path:string;payload:object})=>api.demoCommand!(path,payload),
    retry:false,
    onSettled:async()=>{await cache.invalidateQueries()},
    onError:(error:Error)=>toast.error(error.message),
    onSuccess:(_,variables)=>{if(variables.path.startsWith('reset'))setBody(null);toast.success('Workspace updated')},
  })
  if(status.isError)return <ErrorState error={status.error} retry={status.refetch}/>
  if(!status.data)return <p role="status">Loading scenarios...</p>
  const state:DemoState=status.data
  const current=state.active
  const sample=state.scenarios.find(row=>row.sample===Number(current?.sample??selection))??state.scenarios[0]
  const pending=mutation.isPending
  const submit=(action:string)=>{
    const start=action==='start'
    if(state.real&&['start','reply'].includes(action)&&!window.confirm(start?'Start the collection playbook with Gmail delivery to the authorized inbox? Reminders will continue until you pause or the invoice is put on hold.':'Send this reply once from the authorized test customer?'))return
    if(action==='reset'&&!window.confirm('Clear the invoices, reminders and activity in this scenario? Messages already sent will stay in Gmail.'))return
    mutation.mutate({path:['start','reply'].includes(action)?action:action+'?tag='+encodeURIComponent(current!.tag),payload:start?{sample:sample.sample,seconds:Number(day),confirmDelivery:state.real}:action==='reply'?{body:body??sample.body,tag:current!.tag}:{}})
  }
  return <section className="scenario-workspace" id="scenario-workspace">
    <h2>Scenario workspace</h2>
    <p>{state.real?'Gmail delivery · authorized inboxes only':'Local reply · Gmail delivery off'} · Isolated workspace · Gemini</p>
    <div className="scenario-workspace-row">
      <FilterSelect label="Reply scenario" disabled={!!current||pending} value={String(sample.sample)} onValueChange={key=>{choose(key);setBody(null)}}>
        {state.scenarios.map(item=><option key={item.sample} value={String(item.sample)}>{'Scenario '+item.sample+' / '+item.invoices.map(i=>i.id).join(', ')}</option>)}
      </FilterSelect>
      <FilterSelect label="Collection clock" disabled={!!current||pending} value={current?String(state.seconds):day} onValueChange={setDay}>
        {[15,30,60,120,300,600].map(n=><option key={n} value={String(n)}>{n+'s per day'}</option>)}
      </FilterSelect>
    </div>
    {sample.invoices.map(row=><div className="ops-line" key={row.id}><span>{row.customer} / {row.id}<br/>Due {row.due}</span><b>{money(row.amount)}</b></div>)}
    <p>Reminder days {state.steps.join(', ')} · Clock starts 23 Dec 2026 at noon IST.</p>
    {current&&<>
      <p aria-live="polite">{state.enabled?'Running':'Paused'} / {stamp(state.clock)} IST · {state.reminders} reminders {state.real?'accepted':'simulated'}</p>
      {state.schedule.map((j,i)=><div className="ops-line" key={i}>{j.kind} {j.step===null?'':(j.step+1)} <b>{stamp(j.at)} IST</b></div>)}
      <div className="scenario-workspace-row">
        <Button disabled={pending} onClick={()=>submit(state.enabled?'pause':'resume')}>{state.enabled?'Pause demo':'Resume demo'}</Button>
        <Button disabled={pending||state.enabled} onClick={()=>submit('reset')}>Reset demo</Button>
        <Link className="ops-link" to="/activity/runs">Agent runs</Link>
      </div>
      <p>Pause the scenario to reset it. Resetting keeps messages already delivered to Gmail.</p>
    </>}
    <label>Customer reply<textarea rows={5} value={body??sample.body} disabled={!!current?.submitted||pending} onChange={e=>setBody(e.target.value)}/></label>
    {!current?<Button variant="primary" disabled={pending||agent.data?.processing==='failed'} onClick={()=>submit('start')}>Start scenario</Button>:
    current.submitted?<p role="status">{state.inbound?'Reply received. Check Activity for processing.':'Submitted. Check the test thread before retrying.'}</p>:
    <Button variant="primary" disabled={pending||!state.enabled||state.reminders<sample.invoices.length||!(body??sample.body).trim()} onClick={()=>submit('reply')}>{state.real?'Reply through customer Gmail':'Submit local reply'}</Button>}
    {mutation.error&&<p role="alert">{mutation.error.message}</p>}
  </section>
}
