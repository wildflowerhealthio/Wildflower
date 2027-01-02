import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite-plus'

import base, { devAppServer } from '../../../vite.config.base.ts'
import { launchPageFirstPaint } from '../../../vite.launch-page-first-paint.ts'

/**
 * A SMART-on-FHIR app built as a static bundle into this package's default
 * `dist/`, which `.github/workflows/deploy-pages-site.yml` publishes. One HTML entry, `index.html`:
 * the app root, which starts a SMART launch its URL carries (an EHR's `iss` and
 * `launch`, or a lone `iss`), completes the handshake and renders the app when
 * a callback is in the URL, and shows the standalone connect menu otherwise.
 * A relative `base` so the built assets
 * resolve from whatever path the bundle is served at: its origin's root, or a
 * PR preview's `/pr-<n>/`.
 *
 * `tanstackRouter` must run before `react()` so the generated route tree is
 * in place before the React transform. It reads the route files under
 * `src/routes` and writes `src/routeTree.gen.ts`.
 */
export default defineConfig({
  ...base,
  base: './',
  plugins: [
    tanstackRouter({
      target: 'react',
      routesDirectory: './src/routes',
      generatedRouteTree: './src/routeTree.gen.ts',
      autoCodeSplitting: false,
      // Colocated `*.test.tsx` files live beside the route modules they
      // exercise; without this the route generator would treat them as routes.
      routeFileIgnorePattern: '\\.(test|spec)\\.',
    }),
    react(),
    launchPageFirstPaint({ arrivals: 'launch-arrivals', app: 'derivation' }),
  ],
  // A dev build signs in with this port's root as its redirect, so the dev
  // server must hold exactly it. Run with
  // `vp run -F @wildflowerhealthio/derivation-web dev`.
  server: devAppServer('derivation-dev'),
  build: {
    // Published beside the bundle and referenced from it, so devtools show the
    // original source in production; the deploy also uploads them to Sentry
    // (scripts/ci/upload-sentry-sourcemaps.sh).
    sourcemap: true,
    rolldownOptions: {
      input: {
        main: './index.html',
      },
    },
  },
  test: {
    ...base.test,
    environment: 'jsdom',
    // The pages say every time in the rule's zone. In UTC, a time formatted
    // in the browser's own zone by mistake fails here on an Eastern machine
    // too, where the two zones would agree.
    env: { TZ: 'UTC' },
  },
})
