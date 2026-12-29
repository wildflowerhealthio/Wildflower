import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// The design-system stylesheet stack (tundra-css, the Wildflower palette and
// type scale, the self-hosted fonts) in its load-bearing order. Imported before
// the app's own CSS modules so app styles win on tied specificity.
import '@wildflowerhealthio/react-tundraish/styles'

import { restoreRedirectedUrl } from '@wildflowerhealthio/branding-core'
import { addOsColorSchemeListener } from '@wildflowerhealthio/react-tundraish'
import { AppRoot } from './app-root.tsx'
import { chosenLiftersStoreOver } from './chosen-lifters-store.ts'
import { CHOSEN_LIFTERS_STORAGE_KEY, OPENED_AT_STORAGE_KEY } from './config.ts'
import { openedPageStoreOver } from './opened-page-store.ts'
import type { PageServices } from './session-page.tsx'

// Complete a GitHub Pages 404 redirect before anything reads the URL — see
// "The 404 redirect" in `slices/branding/AGENTS.md`.
restoreRedirectedUrl(window)

// Keep the address the Pebble phone app opened, with the settings and
// `return_to` in its query, before the sign-in navigates away: the OAuth
// callback lands back here without them.
const openedPage = openedPageStoreOver(window.sessionStorage, OPENED_AT_STORAGE_KEY)
openedPage.rememberFrom(new URL(window.location.href))
// The fragment held the finished workouts to write, kept above; out of the
// address, nothing that reads or reports the page's URL sees them.
if (window.location.hash !== '') {
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
}

// Mirror the OS colour preference onto `data-color-scheme` so tundra's dark
// palette (keyed off that attribute, not `prefers-color-scheme`) tracks the OS.
addOsColorSchemeListener()

const page: PageServices = {
  openedPage,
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
