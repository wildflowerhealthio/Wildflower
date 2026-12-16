import { defineConfig } from 'vite-plus'
import base, { tsgoDts } from '../../../../vite.config.base.ts'
import { fileRoutes } from '../../../../vite.config.file-routes.ts'

const routes = fileRoutes({
  target: 'react',
  routesDirectory: './src/routes',
  generatedRouteTree: './src/routeTree.gen.ts',
  autoCodeSplitting: false,
  // Colocated `*.test.tsx` files live beside the route modules they
  // exercise; without this the route generator would treat them as routes
  // and pollute `routeTree.gen.ts`. Mirrors the app's own config.
  routeFileIgnorePattern: '\\.(test|spec)\\.',
})

export default defineConfig({
  ...base,
  plugins: [routes.vite],
  pack: {
    plugins: [routes.pack],
    deps: { resolveDepSubpath: true },
    dts: tsgoDts,
    platform: 'browser',
    exports: false,
    entry: { index: 'src/index.ts' },
  },
  test: {
    ...base.test,
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
})
