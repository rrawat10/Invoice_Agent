import { lazy } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { AppLayout } from './components/layout/AppLayout'
import { AttentionPage } from './features/attention/AttentionPage'

const InvoicesPage = lazy(() => import('./features/invoices/InvoicesPage').then(module => ({ default: module.InvoicesPage })))
const ActivityPage = lazy(() => import('./features/activity/ActivityPage').then(module => ({ default: module.ActivityPage })))
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then(module => ({ default: module.SettingsPage })))

export function App() {
  return <Routes><Route element={<AppLayout />}>
    <Route index element={<AttentionPage />} />
    <Route path="invoices" element={<InvoicesPage />} />
    <Route path="activity" element={<ActivityPage />} />
    <Route path="settings" element={<SettingsPage />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route></Routes>
}
