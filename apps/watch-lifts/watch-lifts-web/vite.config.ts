import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite-plus'

import base, { devAppServer } from '../../../vite.config.base.ts'
import { launchPageFirstPaint } from '../../../vite.launch-page-first-paint.ts'

/**
 * The WatchLifts watchapp's settings page, a SMART-on-FHIR app built as a
 * static bundle into this package's default `dist/`, which
 * `.github/workflows/deploy-pages-site.yml` publishes. One HTML entry,
 * `index.html`: the standalone connect menu when the Pebble phone app opens it
 * (with the weights and `return_to` in the query), and the OAuth redirect
 * target that completes the handshake and renders the session page when a
 * callback is in the URL. No EHR launches it. A relative `base` so the built
 * assets resolve from whatever path the bundle is served at: its origin's
 * root, or a PR preview's `/pr-<n>/`.
 */
export default defineConfig({
  ...base,
  base: './',
  plugins: [react(), launchPageFirstPaint({ arrivals: 'launch-arrivals' })],
  // A dev build signs in with this port's root as its redirect, so the dev
  // server must hold exactly it. Run with
  // `vp run -F @wildflowerhealthio/watch-lifts-web dev`.
  server: devAppServer('watch-lifts-dev'),
  build: {
    rolldownOptions: {
      input: {
        main: './index.html',
      },
    },
  },
  test: {
    ...base.test,
    environment: 'jsdom',
  },
})
