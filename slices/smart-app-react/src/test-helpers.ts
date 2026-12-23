import { cleanup, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import { DEMO_PRESET_LABEL } from '@wildflowerhealthio/smart-app-core'
import { writeConsent } from '@wildflowerhealthio/telemetry-core'

/**
 * Test support for the apps that boot through `SmartAppRoot`.
 *
 * @packageDocumentation
 */

/** Put `location` in place of the page's own. */
const setPageLocation = (location: unknown): void => {
  Object.defineProperty(globalThis, 'location', {
    value: location,
    writable: true,
    configurable: true,
  })
}

/**
 * Open an app's in-browser demo as a returning visitor does, who has answered
 * the telemetry consent dialog: press "Open the demo" on the connect menu,
 * then load the page it sends the browser to. jsdom cannot go there, so the
 * address is caught and the app root rendered again at it. The consent and the
 * address stay on the page, so a test's `afterEach` clears its storage and its
 * history.
 *
 * @param renderAppRoot - Renders the app's root on the page as it stands, with
 *   testing-library's `render`
 */
const openDemoFromMenu = async (renderAppRoot: () => void): Promise<void> => {
  writeConsent(window.localStorage, {
    version: TELEMETRY_CONSENT_COPY.version,
    crashReports: false,
    performance: false,
    decidedAt: '2026-09-29T12:00:00.000Z',
  })
  const addressesSentTo: string[] = []
  const assign = (address: string): void => {
    addressesSentTo.push(address)
  }
  const pageLocation = window.location
  setPageLocation(Object.assign(new URL(pageLocation.href), { assign }))
  try {
    renderAppRoot()
    await userEvent.click(screen.getByRole('button', { name: DEMO_PRESET_LABEL }))
    await waitFor(() => {
      if (addressesSentTo.length !== 1) {
        throw new Error(
          `The menu sent the page to ${addressesSentTo.length} addresses, not to the demo's alone: ${document.body.textContent}`
        )
      }
    })
    window.history.replaceState(null, '', addressesSentTo[0])
  } finally {
    cleanup()
    setPageLocation(pageLocation)
  }
  renderAppRoot()
}

export { openDemoFromMenu }
