import { cleanup, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import { DEMO_COPY, EMPTY_SERVER_COPY } from '@wildflowerhealthio/smart-app-core'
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
 * Press the connect menu's button labelled `presetLabel` as a returning
 * visitor does, who has answered the telemetry consent dialog, then load the
 * page it sends the browser to. jsdom cannot go there, so the address is caught
 * and the app root rendered again at it.
 */
const openPresetFromMenu = async (
  presetLabel: string,
  renderAppRoot: () => void
): Promise<void> => {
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
    await userEvent.click(screen.getByRole('button', { name: presetLabel }))
    await waitFor(() => {
      if (addressesSentTo.length !== 1) {
        throw new Error(
          `The menu sent the page to ${addressesSentTo.length} addresses, not to one: ${document.body.textContent}`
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

/**
 * Open an app's in-browser demo from its connect menu. The consent this answers
 * and the address it leaves stay on the page, so a test's `afterEach` clears
 * its storage and its history.
 *
 * @param renderAppRoot - Renders the app's root on the page as it stands, with
 *   testing-library's `render`
 */
const openDemoFromMenu = (renderAppRoot: () => void): Promise<void> =>
  openPresetFromMenu(DEMO_COPY.presetLabel, renderAppRoot)

/**
 * Open an app on the empty server from its connect menu, as
 * {@link openDemoFromMenu} opens its demo.
 *
 * @param renderAppRoot - Renders the app's root on the page as it stands, with
 *   testing-library's `render`
 */
const openEmptyServerFromMenu = (renderAppRoot: () => void): Promise<void> =>
  openPresetFromMenu(EMPTY_SERVER_COPY.presetLabel, renderAppRoot)

export { openDemoFromMenu, openEmptyServerFromMenu }
