import { describe, expect, it } from 'vitest'
import { readThemePreference, resolveTheme, themeStorageKey } from '../app/theme'

describe('theme preferences', () => {
  it('uses the system preference when browser storage is empty, invalid, or blocked', () => {
    expect(readThemePreference(localStorage)).toBe('system')
    localStorage.setItem(themeStorageKey, 'invalid')
    expect(readThemePreference(localStorage)).toBe('system')
    expect(readThemePreference({ getItem: () => { throw new Error('blocked') } })).toBe('system')
  })

  it('reads the explicit theme independently from demo state', () => {
    localStorage.setItem(themeStorageKey, 'dark')
    localStorage.setItem('ledger-mock-v1-demo', '{}')
    expect(readThemePreference(localStorage)).toBe('dark')
    localStorage.removeItem('ledger-mock-v1-demo')
    expect(readThemePreference(localStorage)).toBe('dark')
  })

  it('honors the OS only in System mode', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })
})
