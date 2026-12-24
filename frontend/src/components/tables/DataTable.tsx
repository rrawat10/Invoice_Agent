import { flexRender } from '@tanstack/react-table'
import type { Table } from '@tanstack/react-table'
import { ArrowDownIcon as ArrowDown, ArrowsDownUpIcon as ArrowDownUp, ArrowUpIcon as ArrowUp, CaretLeftIcon as ChevronLeft, CaretRightIcon as ChevronRight } from '@phosphor-icons/react'
import { Button } from '../ui/primitives'

export function DataTable<T>({ table, label, selectedId, onSelect, className = '' }: {
  table: Table<T>; label: string; selectedId?: string; onSelect?: (id: string) => void; className?: string
}) {
  return <div className={`table-scroll ${className}`} role="region" aria-label={label} tabIndex={0}>
    <table className="data-table" aria-label={label}>
      <thead>{table.getHeaderGroups().map(group => <tr key={group.id}>{group.headers.map(header => {
        const sorted = header.column.getIsSorted()
        const SortIcon = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowDownUp
        return <th key={header.id} scope="col" colSpan={header.colSpan} className={`column-${header.column.id}`}
          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}>
          {header.isPlaceholder ? null : header.column.getCanSort()
            ? <button type="button" className="sort-button" onClick={header.column.getToggleSortingHandler()}>
              {flexRender(header.column.columnDef.header, header.getContext())}<SortIcon className={sorted ? 'sort-active' : 'sort-available'} size={12} aria-hidden="true" />
            </button>
            : flexRender(header.column.columnDef.header, header.getContext())}
        </th>
      })}</tr>)}</thead>
      <tbody>{table.getRowModel().rows.map(row => <tr key={row.id} data-selected={selectedId === row.id || undefined}
        onClick={onSelect ? event => { if (!(event.target as HTMLElement).closest('button, a, input')) onSelect(row.id) } : undefined}>
        {row.getVisibleCells().map(cell => <td className={`column-${cell.column.id}`} key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}
      </tr>)}</tbody>
    </table>
  </div>
}

export function TablePagination<T>({ table }: { table: Table<T> }) {
  const { pageIndex, pageSize } = table.getState().pagination
  const total = table.getRowCount()
  if (!total) return null
  return <div className="table-pagination workspace-footer">
    <span>{pageIndex * pageSize + 1}–{Math.min(total, (pageIndex + 1) * pageSize)} of {total} invoices</span>
    <div><Button size="icon" variant="ghost" aria-label="Previous page" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}><ChevronLeft size={17} /></Button>
      <span>Page {pageIndex + 1} of {table.getPageCount()}</span>
      <Button size="icon" variant="ghost" aria-label="Next page" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}><ChevronRight size={17} /></Button></div>
  </div>
}
