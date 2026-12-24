import { CaretDownIcon } from '@phosphor-icons/react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from './primitives'

export function FilterSelect({ label, icon, active, className, children, ...props }: ComponentProps<'select'> & {
  label: string
  icon?: ReactNode
  active?: boolean
}) {
  return <label className={cn('filter-select', active && 'filter-active', className)}>
    {icon}
    <select aria-label={label} {...props}>{children}</select>
    <CaretDownIcon size={12} className="filter-caret" aria-hidden="true" />
  </label>
}
