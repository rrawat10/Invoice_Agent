import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { useAdapter } from '../../app/adapter'
import { queries } from '../../lib/query'
import { invoiceStatuses, money, stamp } from '../../lib/formatting'
import { ErrorState, TableSkeleton } from '../../components/ui/primitives'
import { PageHeader } from '../../components/layout/AppLayout'
import { totals, dollars } from './summary'

export function Overview() {
  const api=useAdapter()
  const q=queries(api)
  const invoices=useQuery(q.invoices)
  const cases=useQuery(q.cases)
  const activity=useQuery(q.activity)
  const agent=useQuery(q.agent)
  const settings=useQuery({...q.settings, enabled: !!invoices.data})
  const runs=useQuery({...q.runs, enabled: !!cases.data})
  const ops=useQuery({...q.operations, enabled: !!activity.data})
  const failed=[invoices,cases,activity,agent,settings,runs,ops].find(item=>item.isError)
  if(failed?.error)return <ErrorState error={failed.error} retry={failed.refetch}/>
  if(!invoices.data || !cases.data || !activity.data || !agent.data || !settings.data || !runs.data || ops.isPending)return <TableSkeleton label="Loading overview"/>
  const all=invoices.data
  const open=cases.data.filter(c=>c.status==='open')
  const review=new Set(open.map(c=>c.invoiceId))
  const balance=(items:typeof all)=>money(items.reduce((sum,item)=>sum+item.outstandingAmount,0))
  const promises=all.filter(i=>i.paymentPromise?.state==='active').sort((a,b)=>Date.parse(a.paymentPromise!.dueAt)-Date.parse(b.paymentPromise!.dueAt))
  const upcoming=all.filter(i=>i.nextAction).sort((a,b)=>Date.parse(a.nextAction!.scheduledAt)-Date.parse(b.nextAction!.scheduledAt))
  const stats=totals(runs.data)
  const system=ops.data
  const rows=Object.entries(invoiceStatuses).map(([id,entry])=>({id,label:entry.label,items:all.filter(item=>item.status===id)})).filter(row=>row.items.length)
  const age=system?.heartbeat ? ops.dataUpdatedAt-Date.parse(system.heartbeat) : Infinity
  const facts=[
    ['Outstanding',balance(all.filter(i=>i.status!=='paid'&&i.status!=='closed')),'Open balances including review','/invoices'],
    ['Verified collections',system?money(system.verified):'\u2014','Confirmed payments only','/activity'],
    ['Open reviews',open.length,balance(all.filter(i=>review.has(i.id)))+' under review','/attention'],
    ['Active promises',promises.length,'Invoices with a commitment','/invoices?status=promised'],
  ]
  return <div className="page-shell ops-page">
    <PageHeader title="Overview" action={<Link to="/settings" className="ops-link">{settings.data.emailMode==='real'?'Test email enabled':'Dry run · email off'}</Link>}/>
    <div className="ops-grid">
      <div className="ops-stats">{facts.map(([label,value,hint,to])=><Link key={label} to={String(to)}><span>{label}</span><strong>{value}</strong><small>{hint}</small></Link>)}</div>
      <section><h2>Collection pipeline <Link to="/invoices">{all.length} invoices →</Link></h2>
        {rows.map(row=><Link className="ops-line" key={row.id} to={'/invoices?status='+row.id}>
          <span>{row.label}</span><span className="ops-meter"><i style={{width:100*row.items.length/all.length+'%'}}/></span><span>{row.items.length}</span><b>{balance(row.items)}</b>
        </Link>)}
        {!all.length&&<p>No invoices imported.</p>}
        {system&&<p>Closed without payment · {money(system.closedUnpaid)}</p>}
      </section>
      <section><h2>Operations <Link to="/settings">Settings →</Link></h2>
        {Object.entries({'Worker':age>120000 && agent.data.processing==='running'?'Heartbeat overdue':agent.data.processing,'Gmail':agent.data.mailbox,'Last sync':stamp(agent.data.lastSyncAt),'Heartbeat':stamp(system?.heartbeat),'Due jobs':system?.due??'\u2014','Delivery issues':system?.deliveryIssues??'\u2014'}).map(([key,value])=><div className="ops-line" key={key}><span>{key}</span><b>{value}</b></div>)}
        {!!system?.unmatched.length&&<Link className="ops-line" to="/activity/runs">{system.unmatched.length} unmatched replies →</Link>}
      </section>
      {[false,true].map(promise=><section key={String(promise)}><h2>{promise?'Upcoming commitments':'Next scheduled actions'}</h2>
        {(promise?promises:upcoming).slice(0,5).map(i=><Link key={i.id} className="ops-line" to={'/invoices?invoice='+encodeURIComponent(i.id)}><span><b>{i.number}</b> · {promise?money(i.paymentPromise!.amount):i.nextAction!.label}</span><small>{stamp(promise?i.paymentPromise!.dueAt:i.nextAction!.scheduledAt)}</small></Link>)}
        {!(promise?promises:upcoming).length&&<p>{promise?'No active commitments.':'No upcoming actions.'}</p>}</section>)}
      <section><h2>Recent activity <Link to="/activity">View activity →</Link></h2>
        {activity.data.slice(0,5).map(e=><div key={e.id} className="ops-line"><span>{e.description}</span><small>{stamp(e.at)}</small></div>)}
        {!activity.data.length&&<p>No business events yet.</p>}
      </section>
      <section><h2>AI usage <Link to="/activity/runs">Agent runs →</Link></h2>
        <div className="ops-line">Estimated cost (USD)<b>{dollars(stats.cost)}</b></div>
        <div className="ops-line">Execution attempts<b>{stats.count}</b></div>
        <div className="ops-line">Recorded tokens<b>{stats.tokens?.toLocaleString()??'Unknown'}</b></div>
        <p>Paid-equivalent estimate. {stats.missing} runs have incomplete pricing or usage.</p>
      </section>
    </div>
  </div>
}
