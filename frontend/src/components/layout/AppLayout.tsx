import * as Dialog from '@radix-ui/react-dialog'
import { Activity, ChevronRight, CircleHelp, BookOpenText, ClipboardList, FileText, Mail, Menu, PanelLeftClose, PanelLeftOpen, Settings2, X } from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAdapter } from '../../app/adapter'
import { useMedia } from '../../app/use-media'
import { queries } from '../../lib/query'
import type { AgentStatus } from '../../types/domain'
import { Badge, Button, TableSkeleton } from '../ui/primitives'
import type { ReactNode } from 'react'
import { ThemeControl } from './ThemeControl'

const navigation = [
  { label: 'Needs attention', path: '/', icon: ClipboardList },
  { label: 'All invoices', path: '/invoices', icon: FileText },
  { label: 'Activity', path: '/activity', icon: Activity },
  { label: 'Settings', path: '/settings', icon: Settings2 },
]

export function AgentStatusIndicator({ status, error = false, mock = false }: { status?: AgentStatus; error?: boolean; mock?: boolean }) {
  const labels = { idle: mock ? 'Demo idle' : 'Agent idle', running: mock ? 'Demo enabled' : 'Agent running', paused: mock ? 'Demo paused' : 'Agent paused', failed: 'Agent error' }
  return <span className="operational-status" title="Agent processing status"><span className={`status-light ${error || status?.processing === 'failed' ? 'danger-light' : status?.processing === 'running' ? 'success-light' : 'idle-light'}`} />{error ? 'Agent unavailable' : status ? labels[status.processing] : 'Checking agent…'}</span>
}

export function AppSidebar({ compact, onToggle, open, onClose }: { compact: boolean; onToggle: () => void; open: boolean; onClose: () => void }) {
  const api = useAdapter()
  const cases = useQuery(queries(api).cases)
  const count = cases.data?.filter(item => item.status === 'open').length
  return <aside className={`sidebar ${open ? 'sidebar-open' : ''}`} aria-label="Collections workspace">
      <div className="sidebar-brand">
        <NavLink to="/" onClick={onClose} className="brand" aria-label="Ledger home"><span className="brand-mark"><BookOpenText size={19} strokeWidth={1.75} /></span><span className="sidebar-copy"><strong>Ledger</strong><small>Collections</small></span></NavLink>
        <Button variant="ghost" size="icon" className="mobile-close" aria-label="Close navigation" onClick={onClose}><X size={20} /></Button>
      </div>
      <nav aria-label="Main navigation">
        {navigation.map(({ label, path, icon: Icon }) => <NavLink end key={path} to={path} onClick={onClose} aria-label={label} title={label} className={({ isActive }) => `nav-link ${isActive ? 'nav-active' : ''}`}>
          <Icon size={17} strokeWidth={1.85} /><span className="sidebar-copy">{label}</span>
          {path === '/' && count !== undefined && <span className="nav-count sidebar-copy" aria-label={`${count} open cases`}>{count}</span>}
        </NavLink>)}
      </nav>
      <div className="sidebar-footer">
        <div className="workspace-identity" title={api.datasetLabel ?? 'FastAPI workspace'}><span className="status-light idle-light" aria-hidden="true" /><span className="sidebar-copy">{api.mode === 'mock' ? 'Simulation workspace' : 'Live workspace'}</span></div>
        <Button className="collapse-button" variant="ghost" onClick={onToggle} aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} title={compact ? 'Expand sidebar' : 'Collapse sidebar'}>{compact ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}<span className="sidebar-copy">Collapse sidebar</span></Button>
      </div>
    </aside>
}

export function AppHeader({ onMenu }: { onMenu: () => void }) {
  const location = useLocation()
  const api = useAdapter()
  const agent = useQuery(queries(api).agent)
  const label = navigation.find(entry => entry.path === location.pathname)?.label ?? 'Workspace'
  const mailboxLabels = { connected: 'Mailbox connected', disconnected: 'Mailbox disconnected', error: 'Mailbox error' }
  return <header className="app-header">
    <div className="breadcrumbs">
      <Button variant="ghost" size="icon" className="mobile-menu" aria-label="Open navigation" id="mobile-menu-button" onClick={onMenu}><Menu size={21} /></Button>
      <span className="breadcrumb-root">Collections</span><ChevronRight size={14} className="breadcrumb-root" aria-hidden="true" /><span>{label}</span>
    </div>
    <div className="header-indicators">
      <div className="header-agent"><AgentStatusIndicator status={agent.data} error={agent.isError} mock={api.mode === 'mock'} /></div>
      <span className="header-mail" title="Mailbox connection status"><Mail size={15} aria-hidden="true" />{agent.data ? mailboxLabels[agent.data.mailbox] : agent.isError ? 'Mailbox unavailable' : 'Checking mailbox…'}</span>
      <Badge tone={api.mode === 'mock' ? 'blue' : 'neutral'}><span title={api.datasetLabel}>{api.mode === 'mock' ? 'Demo mode' : 'Live mode'}</span></Badge>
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
      <Dialog.Portal><Dialog.Overlay className="mobile-scrim" /><Dialog.Content className="mobile-sidebar-dialog" aria-describedby={undefined} onCloseAutoFocus={event => {
        event.preventDefault()
        document.getElementById('mobile-menu-button')?.focus()
      }}>
        <Dialog.Title className="sr-only">Workspace navigation</Dialog.Title>
        <AppSidebar compact={false} onToggle={() => setOpen(false)} open={open} onClose={() => setOpen(false)} />
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root> : <AppSidebar compact={compact} onToggle={() => setCompactPreference(!compact)} open={false} onClose={() => setOpen(false)} />}
    <div className="app-content"><AppHeader onMenu={() => setOpen(true)} /><main id="main"><Suspense fallback={<TableSkeleton label="Loading workspace" />}><Outlet /></Suspense></main></div>
  </div>
}

export function DataNotice({ children }: { children: ReactNode }) {
  return <div className="data-notice"><CircleHelp size={16} aria-hidden="true" /><span>{children}</span></div>
}
