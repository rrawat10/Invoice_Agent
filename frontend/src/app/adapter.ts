import { createContext, useContext } from 'react'
import type { DataAdapter } from '../lib/api/contracts'

export const AdapterContext = createContext<DataAdapter | null>(null)

export function useAdapter() {
  const adapter = useContext(AdapterContext)
  if (!adapter) throw new Error('The data adapter has not been configured.')
  return adapter
}
