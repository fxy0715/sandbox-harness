import { describe, expect, it } from 'vitest'

import { createAppInfo } from '../../src/desktop/main/app-info.js'

describe('createAppInfo', () => {
  it('returns app metadata and falls back when runtime versions are missing', () => {
    expect(
      createAppInfo({
        name: 'sandbox-harness',
        version: '0.0.0',
        platform: 'win32',
        versions: { node: '22.12.0' },
      }),
    ).toEqual({
      name: 'sandbox-harness',
      version: '0.0.0',
      platform: 'win32',
      electronVersion: 'unknown',
      chromeVersion: 'unknown',
      nodeVersion: '22.12.0',
    })
  })
})
