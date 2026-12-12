import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const windows = process.platform === 'win32'
const localPython = windows ? '../venv/Scripts/python.exe' : '../.venv/bin/python'
const python = process.env.FLOWDROP_PYTHON || (existsSync(localPython) ? localPython : 'python')
const chrome = process.env.FLOWDROP_CHROMIUM

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: 'http://127.0.0.1:5173',
    browserName: 'chromium',
    launchOptions: chrome ? { executablePath: chrome } : undefined,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: '"' + python + '" ../backend/manage.py runserver 127.0.0.1:8000 --noreload',
      url: 'http://127.0.0.1:8000/api/v1/health/',
      reuseExistingServer: !process.env.CI,
      timeout: 45_000,
    },
    {
      command: 'npm run dev -- --host 127.0.0.1',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 45_000,
    },
  ],
})
