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
      // The menu alone, for a page that sends no telemetry: `index` brings the
      // app root, and its crash reporter, with it.
      'connect-menu': 'src/connect-menu.tsx',
    },
  },
  test: {
    ...base.test,
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
})
