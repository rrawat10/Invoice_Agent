import { createColumnHelper, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable } from '@tanstack/react-table'
import { ChevronRight } from 'lucide-react'
import type { Invoice } from '../../types/domain'
import { date, invoiceStatuses, money, stamp } from '../../lib/formatting'
import { StatusBadge } from '../ui/primitives'
import { DataTable, TablePagination } from './DataTable'

const column = createColumnHelper<Invoice>()
export function InvoiceTable({ invoices, selectedId, onSelect }: { invoices: Invoice[]; selectedId?: string; onSelect: (id: string) => void }) {
  const columns = [
    column.accessor('number', { header: 'Invoice', cell: ({ row, getValue }) => <button className="row-link" onClick={() => onSelect(row.id)}>{getValue()}</button> }),
    column.accessor(row => row.customer.name, { id: 'customer', header: 'Customer', cell: info => <span className="customer-cell">{info.getValue()}</span> }),
    column.accessor('originalAmount', { header: 'Original amount', cell: info => money(info.getValue()) }),
    column.accessor('outstandingAmount', { header: 'Outstanding', cell: info => <span className="amount">{money(info.getValue())}</span> }),
    column.accessor('dueDate', { header: 'Due date', cell: info => date(info.getValue()) }),
    column.accessor('daysOverdue', { header: 'Days overdue', cell: info => info.getValue() ? `${info.getValue()}d` : '—' }),
    column.accessor(row => invoiceStatuses[row.status].label, { id: 'status', header: 'Status', cell: info => <StatusBadge status={info.row.original.status} /> }),
    column.accessor('stage', { header: 'Stage', cell: info => info.getValue() }),
    column.accessor(row => row.lastContactAt ?? '', { id: 'lastContactAt', header: 'Last contacted', cell: info => <span title={stamp(info.getValue())}>{date(info.getValue())}</span> }),
    column.accessor(row => row.nextAction?.scheduledAt ?? '', { id: 'nextAction', header: 'Next action', cell: ({ row }) => row.original.nextAction ? <span className="cell-stack" title={stamp(row.original.nextAction.scheduledAt)}>{row.original.nextAction.label}<small>{date(row.original.nextAction.scheduledAt)}</small></span> : '—' }),
    column.display({ id: 'arrow', header: () => <span className="sr-only">View invoice</span>, cell: () => <ChevronRight size={15} aria-hidden="true" /> }),
  ]
  // TanStack Table supplies event handlers and sorting state.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: invoices, columns, getRowId: invoice => invoice.id,
    initialState: { sorting: [{ id: 'number', desc: false }], pagination: { pageSize: 12, pageIndex: 0 } },
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(),
  })
  return <><DataTable table={table} label="Invoices" selectedId={selectedId} onSelect={onSelect} className="invoice-table" /><TablePagination table={table} /></>
}
