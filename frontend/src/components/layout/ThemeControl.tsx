import { CaretDownIcon as ChevronDown, MonitorIcon as Monitor, MoonIcon as Moon, SunIcon as Sun } from '@phosphor-icons/react'
import { useLayoutEffect } from 'react'
import { Toaster } from 'sonner'
import { resolveTheme, setThemePreference, systemThemeQuery, useThemePreference } from '../../app/theme'
import type { ThemePreference } from '../../app/theme'
import { useMedia } from '../../app/use-media'

const options = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
] as const

export function ThemeControl() {
  const preference = useThemePreference()
  const { Icon, label } = options.find(option => option.value === preference) ?? options[2]
  return <div className="theme-picker" title={`Appearance: ${label}`}>
    <Icon size={16} aria-hidden="true" />
    <span aria-hidden="true">{label}</span>
    <ChevronDown className="theme-chevron" size={13} aria-hidden="true" />
    <select aria-label="Color theme" value={preference} onChange={event => setThemePreference(event.target.value as ThemePreference)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </div>
}

export function ThemeEffects() {
  const preference = useThemePreference()
  const systemDark = useMedia(systemThemeQuery)
  const theme = resolveTheme(preference, systemDark)
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  return <Toaster theme={theme} position="bottom-right" richColors closeButton />
}
