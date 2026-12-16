/*
 * What a library package whose TanStack file routes ship through `vp pack`
 * pulls from the repo root: `fileRoutes(options)`, the route-tree generator
 * for both the Vite hooks and the pack build.
 */

import type { Config } from '@tanstack/router-plugin'
import type { TsdownPlugin } from 'vite-plus/pack'

import { Generator } from '@tanstack/router-generator'
import { getConfig } from '@tanstack/router-plugin'
import { tanstackRouter } from '@tanstack/router-plugin/vite'

/** The route-tree generator, once for each place a package's config runs plugins. */
interface FileRoutesPlugins {
  /** For the top-level `plugins`, run by `vp test` and `vp dev`. */
  readonly vite: ReturnType<typeof tanstackRouter>
  /** For `pack.plugins`, the only plugins `vp pack` runs. */
  readonly pack: TsdownPlugin
}

/**
 * Generates `generatedRouteTree` from `routesDirectory` wherever the package's
 * config runs: TanStack's Vite plugin for tests and dev, and TanStack's own
 * `Generator` at the start of the pack build.
 *
 * @param options - The package's TanStack Router options, stated once for both
 *
 * @remarks
 * `vp pack` reads `vite.config.ts` without running Vite plugin hooks, and the
 * Vite plugin generates only from its `configResolved` hook, so without the pack
 * plugin a fresh checkout's `vp run pack` leaves the route tree missing and
 * `vp check` fails on its import. An app built with `vp build` runs Vite's hooks
 * and needs only `tanstackRouter`.
 *
 * @example
 * ```ts
 * const routes = fileRoutes({ target: 'react', routesDirectory: './src/routes', … })
 * export default defineConfig({ ...base, plugins: [routes.vite], pack: { plugins: [routes.pack] } })
 * ```
 */
const fileRoutes = (options: Partial<Config>): FileRoutesPlugins => ({
  vite: tanstackRouter(options),
  pack: {
    name: 'wildflower:file-routes',
    buildStart: async ({ cwd }) => {
      await new Generator({ config: getConfig(options, cwd), root: cwd }).run()
    },
  },
})

export { fileRoutes }
