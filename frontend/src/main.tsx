import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router'
import { ThemeEffects } from './components/layout/ThemeControl'
import { App } from './App'
import { AdapterContext } from './app/adapter'
import { configureAdapter } from './app/bootstrap'
import { queryClient } from './lib/query'
import { ErrorState } from './components/ui/primitives'
import '@fontsource-variable/inter'
import './styles/index.css'

const root = createRoot(document.getElementById('root')!)
configureAdapter().then(adapter => {
  root.render(<StrictMode><AdapterContext.Provider value={adapter}>
    <QueryClientProvider client={queryClient}><BrowserRouter><App /></BrowserRouter><ThemeEffects /></QueryClientProvider>
  </AdapterContext.Provider></StrictMode>)
}).catch((error: Error) => root.render(<ErrorState title="Could not start Ledger" error={error} retry={() => window.location.reload()} />))
