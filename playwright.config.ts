import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:8790',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node scripts/e2e-serve.mjs',
    url: 'http://127.0.0.1:8790/health',
    reuseExistingServer: false,
    timeout: 45_000,
  },
})
