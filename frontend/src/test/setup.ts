import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => { cleanup(); localStorage.clear() })

Object.defineProperty(window, 'matchMedia', { value: (media: string) => ({
  media, matches: false, addEventListener() {}, removeEventListener() {},
}) })
