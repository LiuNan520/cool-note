import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests/e2e', workers: 1, timeout: 60000, reporter: 'list',
  expect: { timeout: 8000 },
  use: { screenshot: 'only-on-failure' }
})
