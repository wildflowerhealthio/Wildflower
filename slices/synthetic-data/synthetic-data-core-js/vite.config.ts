import { defineConfig } from 'vite-plus'
import base, { tsgoDts } from '../../../vite.config.base.ts'

export default defineConfig({
  ...base,
  pack: {
    deps: { resolveDepSubpath: true },
    // `test-helpers` bundles the types of sibling packages it lists under
    // `devDependencies`, resolved to their sources. TypeScript reaches those
    // through `node_modules` and so emits no declarations for them; `vfs` opens
    // each one in the program itself, which does.
    dts: { ...tsgoDts, tsgo: { ...tsgoDts.tsgo, vfs: true } },
    exports: false,
    platform: 'neutral',
    entry: {
      index: 'src/index.ts',
      'test-helpers': 'src/test-helpers.ts',
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
})
