import * as Dialog from '@radix-ui/react-dialog'
import { SquaresFourIcon, EnvelopeSimpleIcon, GearSixIcon, TrayIcon, InfoIcon, ListIcon, PulseIcon, ReceiptIcon, SidebarSimpleIcon, XIcon } from '@phosphor-icons/react'
import { NavLink, Outlet } from 'react-router'
import { Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAdapter } from '../../app/adapter'
import { useMedia } from '../../app/use-media'
import { queries } from '../../lib/query'
import type { AgentStatus } from '../../types/domain'
import { Button, TableSkeleton } from '../ui/primitives'
import type { ReactNode } from 'react'
import { ThemeControl } from './ThemeControl'
import { RecordSearch } from './RecordSearch'

const navigation = [
  { label: 'Overview', path: '/', icon: SquaresFourIcon },
  { label: 'Needs attention', path: '/attention', icon: TrayIcon },
  { label: 'All invoices', path: '/invoices', icon: ReceiptIcon },
  { label: 'Activity', path: '/activity', icon: PulseIcon },
  { label: 'Settings', path: '/settings', icon: GearSixIcon },
]

export function AgentStatusIndicator({ status, error = false, mock = false }: { status?: AgentStatus; error?: boolean; mock?: boolean }) {
  const labels = { idle: mock ? 'Demo idle' : 'Agent idle', running: mock ? 'Demo enabled' : 'Agent running', paused: mock ? 'Demo paused' : 'Agent paused', failed: 'Agent error' }
  const tone = error || status?.processing === 'failed' ? 'danger-light' : status?.processing === 'running' ? 'success-light' : 'idle-light'
  return <span className="operational-status"><span className={`status-light ${tone}`} aria-hidden="true" />{error ? 'Agent unavailable' : status ? labels[status.processing] : 'Checking agent…'}</span>
}

function LedgerBrand({ onClick }: { onClick: () => void }) {
  return <NavLink to="/" onClick={onClick} className="brand" aria-label="Ledger home">
    <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><strong className="sidebar-copy">Ledger</strong>
  </NavLink>
}

export function AppSidebar({ compact, onToggle, mobile, onClose }: { compact: boolean; onToggle: () => void; mobile?: boolean; onClose: () => void }) {
  const api = useAdapter()
  const cases = useQuery(queries(api).cases)
  const agent = useQuery(queries(api).agent)
  const count = cases.data?.filter(item => item.status === 'open').length
  const mailLabels = { connected: 'Mailbox connected', disconnected: 'Mailbox disconnected', error: 'Mailbox error' }
  const mailbox = agent.isError ? 'Mailbox unavailable' : agent.data ? mailLabels[agent.data.mailbox] : 'Checking mailbox…'
  return <aside className={`sidebar ${mobile ? 'sidebar-open' : ''}`} aria-label="Collections workspace">
    <div className="sidebar-brand">
      <LedgerBrand onClick={onClose} />
      {mobile && <Button variant="ghost" size="icon" aria-label="Close navigation" onClick={onClose}><XIcon size={18} /></Button>}
    </div>
    <nav aria-label="Main navigation">
      {navigation.map(({ label, path, icon: Icon }) => <div key={path} className="nav-item">
        {(path === '/' || path === '/activity') && <div className="sidebar-copy nav-section">{path === '/' ? 'Workspace' : 'Operations'}</div>}
        <NavLink end={path !== '/activity'} to={path} onClick={onClose} aria-label={label} title={label}
        className={({ isActive }) => `nav-link ${isActive ? 'nav-active' : ''}`}>
        {({ isActive }) => <><Icon size={19} weight={isActive ? 'duotone' : 'regular'} aria-hidden="true" />
          <span className="sidebar-copy">{label}</span>
          {path === '/attention' && count !== undefined && <span className="nav-count" aria-label={`${count} open cases`}>{count}</span>}
        </>}
      </NavLink></div>)}
    </nav>
    <div className="sidebar-footer">
      <div className="connection-line" title={mailbox}><EnvelopeSimpleIcon size={16} aria-hidden="true" /><span className="sidebar-copy">{mailbox}</span></div>
      {!mobile && <Button className="collapse-button" variant="ghost" onClick={onToggle} aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} title={compact ? 'Expand sidebar' : 'Collapse sidebar'}>
        <SidebarSimpleIcon size={17} /><span className="sidebar-copy">Collapse</span>
      </Button>}
    </div>
  </aside>
}

export function AppHeader({ onMenu }: { onMenu: () => void }) {
  const api = useAdapter()
  const settings = useQuery(queries(api).settings)
  const agent = useQuery(queries(api).agent)
  return <header className="app-header">
    <div className="app-context">
      <Button variant="ghost" size="icon" className="mobile-menu" aria-label="Open navigation" id="mobile-menu-button" onClick={onMenu}><ListIcon size={21} /></Button>
      <span>Collections</span>
    </div>
    <div className="header-indicators">
      <RecordSearch />
      <span className="header-agent"><AgentStatusIndicator status={agent.data} error={agent.isError} mock={api.mode === 'mock'} /></span>
      <span className="environment-label" title={api.datasetLabel}>
        {api.mode === 'mock' ? 'Demo mode' : settings.data?.demo
          ? (settings.data.emailMode === 'real' ? 'Demo / Gmail' : 'Demo / Local')
          : 'Live mode'}
      </span>
      <ThemeControl />
    </div>
  </header>
}

export function PageHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{action && <div className="page-heading-action">{action}</div>}</div>
}

export function AppLayout() {
  const [compactPreference, setCompactPreference] = useState<boolean | null>(null)
  const [open, setOpen] = useState(false)
  const mobile = useMedia('(max-width: 760px)')
  const narrow = useMedia('(max-width: 1120px)')
  const compact = compactPreference ?? narrow
  return <div className={`app-layout ${compact ? 'app-compact' : ''}`}>
    <a className="skip-link" href="#main">Skip to content</a>
    {mobile ? <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="mobile-sidebar-dialog" aria-describedby={undefined} onCloseAutoFocus={event => {
        event.preventDefault()
        document.getElementById('mobile-menu-button')?.focus()
      }}>
        <Dialog.Title className="sr-only">Workspace navigation</Dialog.Title>
        <AppSidebar compact={false} onToggle={() => setOpen(false)} mobile onClose={() => setOpen(false)} />
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root> : <AppSidebar compact={compact} onToggle={() => setCompactPreference(!compact)} onClose={() => setOpen(false)} />}
    <div className="app-content"><AppHeader onMenu={() => setOpen(true)} /><main id="main"><Suspense fallback={<TableSkeleton label="Loading workspace" />}><Outlet /></Suspense></main></div>
  </div>
}

export function DataNotice({ children }: { children: ReactNode }) {
  return <div className="data-notice"><InfoIcon size={16} aria-hidden="true" /><span>{children}</span></div>
}
