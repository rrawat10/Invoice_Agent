import { Slot } from '@radix-ui/react-slot'
import * as Dialog from '@radix-ui/react-dialog'
import { cva } from 'class-variance-authority'
import { WarningCircleIcon as AlertCircle, ArrowUpRightIcon as ArrowUpRight, TrayIcon as Inbox, MagnifyingGlassIcon as Search, XIcon as X } from '@phosphor-icons/react'
import { useRef } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { invoiceStatuses } from '../../lib/formatting'
import type { InvoiceStatus } from '../../types/domain'

export const cn = (...classes: Parameters<typeof clsx>) => twMerge(clsx(classes))
const buttonStyles = cva('button', { variants: { variant: { primary: 'button-primary', outline: 'button-outline', ghost: 'button-ghost', danger: 'button-danger' }, size: { default: '', icon: 'button-icon', small: 'button-small' } }, defaultVariants: { variant: 'outline', size: 'default' } })

export function Button({ asChild, variant, size, className, ...props }: ComponentProps<'button'> & { asChild?: boolean; variant?: 'primary' | 'outline' | 'ghost' | 'danger'; size?: 'default' | 'icon' | 'small' }) {
  const Component = asChild ? Slot : 'button'
  return <Component type={asChild ? undefined : 'button'} className={cn(buttonStyles({ variant, size }), className)} {...props} />
}

export function Badge({ tone = 'neutral', dot = false, children }: { tone?: string; dot?: boolean; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{dot && <span className="badge-dot" aria-hidden="true" />}{children}</span>
}

export function StatusBadge({ status }: { status: InvoiceStatus }) {
  const entry = invoiceStatuses[status]
  return <span className={`badge badge-${entry.tone} status-inline`}><span className="badge-dot" aria-hidden="true" />{entry.label}</span>
}

export function SearchField({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string }) {
  return <label className="search-field">
    <Search size={16} aria-hidden="true" />
    <input type="search" aria-label={label} placeholder={placeholder ?? label} value={value} onChange={event => onChange(event.target.value)} />
  </label>
}

export function ErrorState({ error, retry, title = 'Could not load this data' }: { error: Error; retry?: () => unknown; title?: string }) {
  return <div className="empty-state error-state" role="alert">
    <span className="state-icon"><AlertCircle size={20} /></span>
    <h3>{title}</h3><p>{error.message}</p>
    {retry && <Button onClick={() => void retry()}>Try again</Button>}
  </div>
}

export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="empty-state">
    <span className="state-icon"><Inbox size={21} /></span><h3>{title}</h3><p>{children}</p>{action}
  </div>
}

export function TableSkeleton({ label = 'Loading records' }: { label?: string }) {
  return <div className="skeleton-list" role="status" aria-label={label}>
    {Array.from({ length: 6 }, (_, index) => <div key={index} className="skeleton-row"><span /><span /><span /></div>)}
  </div>
}

export function ConfirmDialog({ title, description, open, onOpenChange, busy, children, footer }: {
  title: string; description: string; open: boolean; onOpenChange: (value: boolean) => void; busy?: boolean; children?: ReactNode; footer?: ReactNode
}) {
  const returnFocus = useRef<HTMLElement | null>(null)
  return <Dialog.Root open={open} onOpenChange={value => { if (!busy) onOpenChange(value) }}>
    <Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="dialog-content"
      onOpenAutoFocus={() => { returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null }}
      onCloseAutoFocus={event => {
        if (returnFocus.current?.isConnected) { event.preventDefault(); returnFocus.current.focus() }
      }}>
      <Dialog.Title>{title}</Dialog.Title><Dialog.Description>{description}</Dialog.Description>
      <Dialog.Close asChild><Button variant="ghost" size="icon" className="dialog-close" aria-label="Close dialog" disabled={busy}><X size={18} /></Button></Dialog.Close>
      {children}{footer && <div className="dialog-footer">{footer}</div>}
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>
}

export function ExternalTrace({ href }: { href?: string }) {
  if (!href) return null
  let url: URL
  try { url = new URL(href) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  return <a className="text-link" href={url.href} target="_blank" rel="noopener noreferrer">View execution trace <ArrowUpRight size={14} /></a>
}
