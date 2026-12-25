import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'
export default defineConfig({
  resolve: { alias: {
    '@cool-note/contracts': resolve('packages/contracts/src/index.ts'),
    '@cool-note/features': resolve('packages/features/src/index.tsx')
  } },
  test: { include: ['{apps,packages,tests}/**/*.test.{ts,tsx}'], testTimeout: 20000, maxWorkers: 3 }
})
