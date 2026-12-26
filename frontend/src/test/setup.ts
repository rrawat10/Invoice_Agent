import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => { cleanup(); localStorage.clear() })

Object.defineProperty(window, 'matchMedia', { value: (media: string) => ({
  media, matches: false, addEventListener() {}, removeEventListener() {},
}) })

// jsdom has no pointer capture or scrolling geometry for portalled lists.
if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => undefined
