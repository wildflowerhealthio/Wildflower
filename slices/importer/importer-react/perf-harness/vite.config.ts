import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite-plus'

import base from '../../../../vite.config.base.ts'

/**
 * The import plan page in Chromium (#1566), driven by run.ts.
 *
 * HARNESS_MODE=timing (default): minified production build, for timings.
 * HARNESS_MODE=count: unminified production build whose `react/jsx-runtime`
 * is a shim counting every function component's renders by name.
 */
const mode = process.env.HARNESS_MODE ?? 'timing'

const shim = fileURLToPath(new URL('./count-jsx-runtime.ts', import.meta.url))

const countingJsxRuntime: Plugin = {
  name: 'counting-jsx-runtime',
  enforce: 'pre',
  resolveId(id, importer) {
    if (mode !== 'count') return null
    if (id !== 'react/jsx-runtime' || importer === shim) return null
    return shim
  },
}

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [countingJsxRuntime, react()],
  build: {
    outDir: `dist-${mode}`,
    emptyOutDir: true,
    minify: mode !== 'count',
    sourcemap: false,
  },
  preview: { port: mode === 'count' ? 47662 : 47661, strictPort: true, host: '127.0.0.1' },
})
