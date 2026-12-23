import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH },
    trace: 'retain-on-failure',
  },
  webServer: [
    { command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI, env: { VITE_DATA_MODE: 'mock', VITE_MOCK_DATASET: 'demo' } },
    { command: 'npm run dev -- --host 127.0.0.1 --port 4174 --strictPort --bypass-lock', url: 'http://127.0.0.1:4174', reuseExistingServer: !process.env.CI, env: { VITE_DATA_MODE: 'live', VITE_API_BASE_URL: '/api' } },
  ],
})
