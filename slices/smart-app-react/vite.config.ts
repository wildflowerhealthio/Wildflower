import { defineConfig } from 'vite-plus'

import base, { tsgoDts } from '../../vite.config.base.ts'

export default defineConfig({
  ...base,
  pack: {
    deps: { resolveDepSubpath: true },
    dts: tsgoDts,
    platform: 'neutral',
    exports: false,
    entry: {
      index: 'src/index.ts',
      'test-helpers': 'src/test-helpers.ts',
      // For a page that sends no telemetry: see the entry's own comment.
      'connect-menu': 'src/connect-menu-entry.ts',
    },
  },
  test: {
    ...base.test,
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
})
