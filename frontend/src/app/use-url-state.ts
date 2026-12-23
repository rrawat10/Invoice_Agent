import { useSearchParams } from 'react-router'

export function useUrlState() {
  const [params, setParams] = useSearchParams()
  const change = (values: Record<string, string | null>, replace = true) => {
    setParams(current => {
      const next = new URLSearchParams(current)
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      return next
    }, { replace, preventScrollReset: true })
  }
  return { params, change }
}
