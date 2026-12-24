import { createColumnHelper, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable } from '@tanstack/react-table'
import { useEffect } from 'react'
import type { Invoice } from '../../types/domain'
import { date, invoiceStatuses, money, stamp } from '../../lib/formatting'
import { StatusBadge } from '../ui/primitives'
import { DataTable, TablePagination } from './DataTable'

const column = createColumnHelper<Invoice>()
export function InvoiceTable({ invoices, selectedId, onSelect }: { invoices: Invoice[]; selectedId?: string; onSelect: (id: string) => void }) {
  const columns = [
    column.accessor('number', { header: 'Invoice', cell: ({ row, getValue }) => <div>
      <button className="row-link" data-invoice={row.id} title={getValue()} aria-current={selectedId === row.id ? 'true' : undefined} onClick={() => onSelect(row.id)}>{getValue()}</button>
      <span className="invoice-customer-mobile" title={row.original.customer.name}>{row.original.customer.name}</span>
    </div> }),
    column.accessor(row => row.customer.name, { id: 'customer', header: 'Customer', cell: info => <span className="customer-cell" title={info.getValue()}>{info.getValue()}</span> }),
    column.accessor('originalAmount', { header: 'Original amount', cell: info => money(info.getValue()) }),
    column.accessor('outstandingAmount', { header: 'Outstanding', cell: ({ row, getValue }) => <div>
      <span className="amount">{money(getValue())}</span>
      <small className="invoice-original-mobile">Orig. {money(row.original.originalAmount)}</small>
    </div> }),
    column.accessor('dueDate', { header: 'Due date', cell: info => date(info.getValue()) }),
    column.accessor('daysOverdue', { header: 'Overdue', cell: info => info.getValue() ? `${info.getValue()}d` : '—' }),
    column.accessor(row => invoiceStatuses[row.status].label, { id: 'status', header: 'Status', cell: info => <StatusBadge status={info.row.original.status} /> }),
    column.accessor('stage', { header: 'Stage', cell: info => info.getValue() }),
    column.accessor(row => row.lastContactAt ?? '', { id: 'lastContactAt', header: 'Last contact', cell: info => <span title={stamp(info.getValue())}>{date(info.getValue())}</span> }),
    column.accessor(row => row.nextAction?.scheduledAt ?? '', { id: 'nextAction', header: 'Next action', cell: ({ row }) => row.original.nextAction ? <span className="cell-stack" title={stamp(row.original.nextAction.scheduledAt)}>{row.original.nextAction.label}<small>{date(row.original.nextAction.scheduledAt)}</small></span> : '—' }),
  ]
  // TanStack Table supplies event handlers and sorting state.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: invoices, columns, getRowId: invoice => invoice.id,
    initialState: { sorting: [{ id: 'number', desc: false }], pagination: { pageSize: 12, pageIndex: 0 } },
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(),
  })
  useEffect(() => {
    if (!selectedId) return
    const index = table.getSortedRowModel().rows.findIndex(row => row.id === selectedId)
    if (index < 0) return
    table.setPageIndex(Math.floor(index / table.getState().pagination.pageSize))
  }, [selectedId, table])

  return <><DataTable table={table} label="Invoices" selectedId={selectedId} onSelect={onSelect} className="invoice-table" /><TablePagination table={table} /></>
}
