import { defineConfig } from 'vite-plus'

import base, { tsgoDts } from '../../../vite.config.base.ts'

export default defineConfig({
  ...base,
  pack: {
    deps: { resolveDepSubpath: true },
    dts: tsgoDts,
    platform: 'neutral',
    exports: false,
    entry: {
      index: 'src/snapshot-files.ts',
      'demo-seed': 'src/demo-seed.ts',
      'open-demo': 'src/open-demo.ts',
      'test-helpers': 'src/test-helpers.ts',
    },
  },
  test: {
    ...base.test,
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
})
