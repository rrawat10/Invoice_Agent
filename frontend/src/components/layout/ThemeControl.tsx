import { FilterSelect } from '../ui/controls'
import { MonitorIcon as Monitor, MoonIcon as Moon, SunIcon as Sun } from '@phosphor-icons/react'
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
  const { Icon } = options.find(option => option.value === preference) ?? options[2]
  return <FilterSelect label="Color theme" className="theme-picker" icon={<Icon size={16} aria-hidden="true" />} value={preference} onValueChange={value => setThemePreference(value as ThemePreference)}>
    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </FilterSelect>
}

export function ThemeEffects() {
  const preference = useThemePreference()
  const systemDark = useMedia(systemThemeQuery)
  const theme = resolveTheme(preference, systemDark)
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  return <Toaster theme={theme} position="bottom-right" richColors closeButton />
}
