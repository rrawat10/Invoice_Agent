import { createColumnHelper, getCoreRowModel, getSortedRowModel, useReactTable } from '@tanstack/react-table'
import type { OnChangeFn, SortingState } from '@tanstack/react-table'
import { ChevronRight } from 'lucide-react'
import type { ReviewCase, Invoice } from '../../types/domain'
import { money, reasons, stamp } from '../../lib/formatting'
import { Badge } from '../ui/primitives'
import { DataTable } from './DataTable'

export interface QueueRow { item: ReviewCase; invoice: Invoice }
const column = createColumnHelper<QueueRow>()
const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
const short = (value: string | null) => value ? shortDate.format(new Date(value)) : '—'

export function CaseTable({ rows, selectedId, onSelect, sorting, onSortingChange }: {
  rows: QueueRow[]; selectedId?: string; onSelect: (id: string) => void; sorting: SortingState; onSortingChange: OnChangeFn<SortingState>
}) {
  const columns = [
    column.accessor(row => row.invoice.number, { id: 'number', header: () => <><span className="queue-full-label">Invoice</span><span className="queue-compact-label">Invoice / customer</span></>, cell: ({ row, getValue }) => <div className="queue-record">
      <button type="button" title={getValue()} className="row-link" aria-current={selectedId === row.id ? 'true' : undefined} onClick={() => onSelect(row.id)}>{getValue()}</button>
      <span className="queue-record-customer" title={row.original.invoice.customer.name}>{row.original.invoice.customer.name}</span>
    </div> }),
    column.accessor(row => row.invoice.customer.name, { id: 'customer', header: 'Customer', cell: info => <span className="customer-cell" title={info.getValue()}>{info.getValue()}</span> }),
    column.accessor(row => row.invoice.outstandingAmount, { id: 'outstanding', header: 'Outstanding', cell: info => <span className="amount">{money(info.getValue())}</span> }),
    column.accessor(row => reasons[row.item.reason].label, { id: 'reason', header: 'Reason', cell: ({ row }) => { const reason = reasons[row.original.item.reason]; return <Badge tone={reason.tone} dot>{reason.label}</Badge> } }),
    column.accessor(row => Date.parse(row.item.escalatedAt), { id: 'escalated', header: 'Escalated', cell: ({ row }) => <time dateTime={row.original.item.escalatedAt} title={stamp(row.original.item.escalatedAt)}>{short(row.original.item.escalatedAt)}</time> }),
    column.accessor(row => row.item.lastResponseAt ? Date.parse(row.item.lastResponseAt) : undefined, { id: 'response', header: 'Last reply', sortUndefined: 'last', cell: ({ row }) => {
      const lastReply = row.original.item.lastResponseAt
      return lastReply ? <time dateTime={lastReply} title={stamp(lastReply)}>{short(lastReply)}</time> : <span aria-label="No customer reply">—</span>
    } }),
    column.accessor(row => row.item.status, { id: 'caseStatus', header: 'Status', cell: info => <span className="case-state">{info.getValue() === 'open' ? 'Open' : 'Resolved'}</span> }),
    column.display({ id: 'arrow', header: () => <span className="sr-only">View case</span>, cell: () => <ChevronRight size={15} aria-hidden="true" /> }),
  ]
  // TanStack Table supplies event handlers and sorting state.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: rows, columns, getRowId: row => row.item.id, state: { sorting }, onSortingChange,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(),
  })
  return <><DataTable table={table} label="Review cases" selectedId={selectedId} onSelect={onSelect} className="queue-table" />
    <div className="queue-footer"><span>{rows.length} {rows.length === 1 ? 'case' : 'cases'}</span><span>All times IST</span></div></>
}
