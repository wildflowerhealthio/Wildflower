import { defineConfig } from 'vite-plus'
import base, { cpuBoundTest, tsgoDts } from '../../../vite.config.base.ts'

export default defineConfig({
  ...base,
  pack: {
    deps: { resolveDepSubpath: true },
    dts: tsgoDts,
    // The package.json "exports" field is hand-maintained so that a "source"
    // condition can sit alongside each sub-path's dist entry.
    exports: false,
    platform: 'neutral',
    // One entry per sub-path of the package, packed together so the code two
    // sub-paths share is emitted once.
    entry: {
      'formats/index': 'src/formats/index.ts',
      'domain/index': 'src/domain/index.ts',
      'planning/index': 'src/planning/index.ts',
      'review/index': 'src/review/index.ts',
      'writing/index': 'src/writing/index.ts',
      'import-machine/index': 'src/import-machine/index.ts',
      'import-with-suggestions/index': 'src/import-with-suggestions/index.ts',
      'testing/index': 'src/testing/index.ts',
    },
  },
  test: {
    ...cpuBoundTest,
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    benchmark: {
      // In benchmark mode Vitest counts every call of a module's export
      // getters, to warn when a benchmark makes many; the import plan makes
      // millions, and the counting took a sixth of a choice's time.
      // Suppressing the warning stops the counting.
      suppressExportGetterWarnings: true,
    },
  },
})
