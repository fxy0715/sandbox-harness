import { describe, expect, it } from 'vitest'

import { isAllowedNavigation } from '../../src/desktop/main/navigation.js'

describe('isAllowedNavigation', () => {
  it('allows same-origin navigation in development', () => {
    expect(isAllowedNavigation('http://localhost:5173/settings', 'http://localhost:5173')).toBe(true)
    expect(isAllowedNavigation('https://example.com', 'http://localhost:5173')).toBe(false)
    expect(isAllowedNavigation('http://localhost:5173.evil.test', 'http://localhost:5173')).toBe(false)
  })

  it('allows only the renderer file in production', () => {
    const renderer = 'file:///app/out/renderer/index.html'

    expect(isAllowedNavigation(renderer, renderer)).toBe(true)
    expect(isAllowedNavigation('file:///app/out/renderer/other.html', renderer)).toBe(false)
    expect(isAllowedNavigation('https://example.com', renderer)).toBe(false)
  })

  it('rejects malformed URLs', () => {
    expect(isAllowedNavigation('not a url', 'http://localhost:5173')).toBe(false)
  })
})
