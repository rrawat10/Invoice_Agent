import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Dialog from '@radix-ui/react-dialog'
import { Link } from 'react-router'
import { useAdapter } from '../../app/adapter'
import { queries } from '../../lib/query'
import { dayKey, stamp } from '../../lib/formatting'
import { FilterSelect } from '../../components/ui/controls'
import { Button, ErrorState, SearchField, TableSkeleton } from '../../components/ui/primitives'
import type { RunRecord } from '../../types/domain'
import { dollars, duration, seconds, totals } from './summary'

function RunDetail({row}:{row:RunRecord}) {
  const usage=row.usage
  return <Dialog.Portal><Dialog.Overlay className="dialog-overlay"/><Dialog.Content className="run-panel">
    <div className="ops-line"><Dialog.Title>Agent run</Dialog.Title><Dialog.Close asChild><Button size="small">Close</Button></Dialog.Close></div>
    <Dialog.Description>{usage?.localInjection?'Local reply':row.trigger==='gmail_reply'?'Gmail reply':row.trigger} · {stamp(row.startedAt)} IST</Dialog.Description>
    <div className="ops-line">Status<b>{row.status}</b></div>
    <div className="ops-line">Processing<b>{seconds(duration(row))}</b></div>
    <div className="ops-line">Reply to outcome<b>{seconds(row.finishedAt ? Date.parse(row.finishedAt)-Date.parse(row.receivedAt) : null)}</b></div>
    <div className="ops-line">Invoice{row.invoiceIds.length!==1?'s':''}<div>{row.invoiceIds.map(id=><Link key={id} to={'/invoices?invoice='+encodeURIComponent(id)}>{id} </Link>)}</div></div>
    <div className="ops-line">Workspace<b>{usage?.mode??'Unknown'}</b></div>
    <div className="ops-line">Attempt<b>{usage?.attempt??'Unknown'}</b></div>
    <div className="ops-line">Estimated run cost<b>{dollars(totals([row]).cost)}</b></div>
    <h3>Execution</h3>
    {usage?.timing && Object.entries(usage.timing).map(([field,t])=><div className="ops-line" key={field}>{field.replace(/Ms$/,'').replace(/[A-Z]/g,c=>' '+c.toLowerCase())}<b>{seconds(t)}</b></div>)}
    {!usage?<p>Generation and tool usage was not recorded for this attempt.</p>:<>
      <p>Prompt {usage.promptVersion} · {usage.generations.length} generations · {usage.tools.length} tool calls</p>
      {usage.generations.map((call,i)=><section key={i}><div className="ops-line"><b>{call.model}</b>{seconds(call.durationMs)}</div>
        <p>Input {call.input??'\u2014'} (cached {call.cached??'\u2014'}) · Output {call.output??'\u2014'} (reasoning {call.reasoning??'\u2014'})</p>
        <p>{dollars(call.estimatedUsd)} estimated · {call.state}</p>
        {call.ratesPerMillion&&<p>USD per million · input / output / cached: {call.ratesPerMillion.join(' / ')}</p>}
      </section>)}
      {usage.tools.map((tool,i)=><div className="ops-line" key={i}>{tool.name} · {tool.state}<b>{seconds(tool.durationMs)}</b></div>)}
    </>}
    <h3>Business outcome</h3>
    {usage?.validation && <p>Validation: {usage.validation} {usage.failureClass}</p>}
    {usage?.decisions?.map((step,index)=><div key={index} className="ops-line">Proposal<b>{step.action.replaceAll('_',' ')}</b></div>)}
    {row.status==='failed'&&<p>Check the linked activity before retrying this attempt.</p>}
    {row.actions.map((a,i)=><div key={i} className="run-action">{a.description}{a.reason&&<p>{a.reason}</p>}</div>)}
    {!row.actions.length&&<p>No linked events.</p>}
    {row.traceUrl&&<a className="ops-link" href={row.traceUrl} target="_blank" rel="noopener noreferrer">Open Langfuse trace ↗</a>}
  </Dialog.Content></Dialog.Portal>
}

export function AgentRuns(){
  const api=useAdapter()
  const runs=useQuery(queries(api).runs)
  const invoices=useQuery(queries(api).invoices)
  const operations=useQuery(queries(api).operations)
  const [q,setQ]=useState('')
  const [status,setStatus]=useState('')
  const [model,setModel]=useState('')
  const [from,setFrom]=useState('')
  const [to,setTo]=useState('')
  if(runs.isError)return <ErrorState error={runs.error} retry={runs.refetch}/>
  if(!runs.data)return <TableSkeleton label="Loading agent runs"/>
  const names=new Map(invoices.data?.map(i=>[i.id,i.customer.name]))
  const rows=runs.data.filter(r=>{
    const day=dayKey(r.startedAt)
    return (!from||day>=from)&&(!to||day<=to)&&(!status||r.status===status)&&(!model||r.usage?.generations.some(call=>call.model===model))&&(!q.trim()||r.invoiceIds.some(i=>(i+' '+(names.get(i)??'')).toLowerCase().includes(q.trim().toLowerCase())))
  })
  const stats=totals(rows)
  const metrics=[
    ['Attempts',stats.count],['Completed',stats.completed],['Failed',stats.failed],['Success rate',stats.success],
    ['Median',seconds(stats.median)],['P95',seconds(stats.p95)],['Tokens',stats.tokens?.toLocaleString()??'Unknown'],['Est. USD',dollars(stats.cost)]
  ]
  return <div className="run-view">
    {!!operations.data?.unmatched?.length && <section className="unmatched"><h2>Unmatched replies</h2><p>Review these replies before taking action. No invoice was selected.</p>
    {operations.data.unmatched.map(message=><details key={message.id}><summary>{stamp(message.at)} · {message.subject||'No subject'}</summary><p>{message.body}</p></details>)}</section>}
    <div className="ops-stats run-stats">{metrics.map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <p>Mean runtime {seconds(stats.average)}. Mean estimated cost per attempt {dollars(stats.averageCost)}. Success uses finished attempts. P95 requires 20 timings. Paid-equivalent estimates cover recorded usage only. {stats.missing} attempts have incomplete data.</p>
    <div className="run-controls">
      <SearchField label="Search runs" value={q} onChange={setQ} placeholder="Invoice or customer"/>
      <FilterSelect label="Run status" value={status} onValueChange={setStatus} active={!!status}>
        <option value="">All statuses</option><option value="started">Started</option><option value="completed">Completed</option><option value="failed">Failed</option>
      </FilterSelect>
      <FilterSelect label="Run model" value={model} onValueChange={setModel} active={!!model}>
        <option value="">All models</option>
        {[...new Set(runs.data.flatMap(row=>row.usage?.generations.map(call=>call.model)??[]))].map(name=><option key={name} value={name}>{name}</option>)}
      </FilterSelect>
      <label>From <input type="date" value={from} max={to||undefined} onChange={e=>setFrom(e.target.value)}/></label>
      <label>To <input type="date" value={to} min={from||undefined} onChange={e=>setTo(e.target.value)}/></label>
      {(from||to||q||status||model)&&<Button onClick={()=>{setFrom('');setTo('');setStatus('');setModel('');setQ('')}}>Clear filters</Button>}
    </div>
    <div className="run-list">
      <div className="run-row run-head">{['Started · IST','Invoice','Status','Model','Duration','Tokens','Est. USD'].map(label=><span key={label}>{label}</span>)}</div>
      {rows.map(row=>{
        const measured=totals([row])
        return <Dialog.Root key={row.id}><Dialog.Trigger className="run-row">
          <span>{stamp(row.startedAt)}</span><b>{row.invoiceIds.join(', ')||'Unmatched'}</b>
          <span className={'execution '+row.status}>{row.status}</span>
          <span>{row.usage?.generations[0]?.model??'Unknown'}</span>
          <span>{seconds(duration(row))}</span><span>{measured.tokens?.toLocaleString()??'\u2014'}</span><span>{dollars(measured.cost)}{measured.missing&&measured.cost!==undefined?'*':''}</span>
        </Dialog.Trigger><RunDetail row={row}/></Dialog.Root>
      })}
      {!rows.length&&<p>{runs.data.length?'No runs match these filters.':'No recorded agent attempts yet.'}</p>}
    </div>
  </div>
}
