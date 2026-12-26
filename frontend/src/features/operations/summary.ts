import type { RunRecord } from '../../types/domain'

export const dollars = (amount?: number) => amount === undefined ? 'Unknown' : new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', minimumFractionDigits:4, maximumFractionDigits:7}).format(amount)
export const seconds = (ms: number | null) => ms === null ? '\u2014' : (ms / 1000).toFixed(1) + 's'
export const duration = (r:RunRecord) => r.finishedAt ? Date.parse(r.finishedAt)-Date.parse(r.startedAt) : null

export function totals(rows:RunRecord[]) {
  const runs = Array.from(new Map(rows.map(row => [row.id,row])).values())
  const completed = runs.filter(row => row.status === 'completed').length
  const failed = runs.filter(row => row.status === 'failed').length
  const times = runs.flatMap(row => duration(row) ?? []).sort((a,b)=>a-b)
  const middle = Math.floor(times.length/2)
  const measured = runs.flatMap(row => row.usage?.generations ?? [])
  const priced = measured.flatMap(call => call.estimatedUsd ?? [])
  const known = measured.filter(call => call.input !== undefined && call.output !== undefined)
  const missing = runs.filter(row => !row.usage || row.usage.generations.some(call => call.estimatedUsd === undefined)).length
  return {
    count:runs.length, completed, failed,
    success:completed+failed ? Math.round(100*completed/(completed+failed))+'%' : '\u2014',
    average:times.length ? times.reduce((sum,t)=>sum+t,0)/times.length : null,
    median:times.length ? (times[middle]+times[Math.floor((times.length-1)/2)])/2 : null,
    p95:times.length>=20 ? times[Math.ceil(times.length*.95)-1] : null,
    averageCost:priced.length && !missing ? priced.reduce((sum,x)=>sum+x,0)/runs.length : undefined,
    cost:priced.length ? priced.reduce((a,b)=>a+b,0) : undefined, missing,
    tokens:known.length ? known.reduce((sum,call)=>sum+(call.input??0)+(call.output??0),0) : undefined,
  }
}
