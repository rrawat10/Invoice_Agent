import { useSyncExternalStore } from 'react'

export const themeStorageKey = 'ledger:color-theme'
export const systemThemeQuery = '(prefers-color-scheme: dark)'
export type ThemePreference = 'light' | 'dark' | 'system'

export function readThemePreference(storage: Pick<Storage, 'getItem'>): ThemePreference {
  try {
    const value = storage.getItem(themeStorageKey)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean) {
  return preference === 'system' ? (systemDark ? 'dark' : 'light') : preference
}

function storedPreference(): ThemePreference {
  try { return readThemePreference(window.localStorage) } catch { return 'system' }
}

let preference = storedPreference()
const listeners = new Set<() => void>()

function applyPreference(value: ThemePreference) {
  preference = value
  listeners.forEach(listener => listener())
}

function onStorage(event: StorageEvent) {
  if (event.key === themeStorageKey || event.key === null) applyPreference(storedPreference())
}

function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) window.removeEventListener('storage', onStorage)
  }
}

export function setThemePreference(value: ThemePreference) {
  try { window.localStorage.setItem(themeStorageKey, value) } catch { /* Keep the preference for this session. */ }
  applyPreference(value)
}

export function useThemePreference() {
  return useSyncExternalStore(subscribe, () => preference, () => 'system' as const)
}
