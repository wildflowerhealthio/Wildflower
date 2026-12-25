import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// The design-system stylesheet stack (tundra-css, the Wildflower palette and
// type scale, the self-hosted fonts) in its load-bearing order. Imported before
// the app's own CSS modules so app styles win on tied specificity.
import '@wildflowerhealthio/react-tundraish/styles'

import { restoreRedirectedUrl } from '@wildflowerhealthio/branding-core'
import { ReturnTargetStore } from '@wildflowerhealthio/pebble-configuration'
import { addOsColorSchemeListener } from '@wildflowerhealthio/react-tundraish'
import { AppRoot } from './app-root.tsx'
import { chosenLiftersStoreOver } from './chosen-lifters-store.ts'
import { CHOSEN_LIFTERS_STORAGE_KEY, RETURN_TO_STORAGE_KEY, WEIGHTS_STORAGE_KEY } from './config.ts'
import { openedWeightsStoreOver } from './opened-weights-store.ts'
import type { PageInputs } from './session-page.tsx'

// Complete a GitHub Pages 404 redirect before anything reads the URL — see
// "The 404 redirect" in `slices/branding/AGENTS.md`.
restoreRedirectedUrl(window)

// Keep what the Pebble phone app and the watchapp's PebbleKit JS opened the
// page with, `return_to` and the weights, before the sign-in navigates away:
// the OAuth callback lands back here without them.
const pageUrl = new URL(window.location.href)
const returnTargets = ReturnTargetStore.fromWebStorage(window.sessionStorage, RETURN_TO_STORAGE_KEY)
const openedWeights = openedWeightsStoreOver(window.sessionStorage, WEIGHTS_STORAGE_KEY)
returnTargets.rememberFrom(pageUrl)
openedWeights.rememberFrom(pageUrl)

// Mirror the OS colour preference onto `data-color-scheme` so tundra's dark
// palette (keyed off that attribute, not `prefers-color-scheme`) tracks the OS.
addOsColorSchemeListener()

const page: PageInputs = {
  returnTargets,
  openedWeights,
  chosenLifters: chosenLiftersStoreOver(window.localStorage, CHOSEN_LIFTERS_STORAGE_KEY),
  navigate: (url) => {
    window.location.assign(url)
  },
}

const container = document.getElementById('root')
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <AppRoot page={page} />
    </StrictMode>
  )
}
