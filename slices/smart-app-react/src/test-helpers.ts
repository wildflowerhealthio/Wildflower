import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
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
 * address is caught and the app root rendered again at it.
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
  const { promise: demoAddress, resolve: assign } = Promise.withResolvers<string>()
  const pageLocation = window.location
  setPageLocation(Object.assign(new URL(pageLocation.href), { assign }))
  try {
    renderAppRoot()
    await userEvent.click(screen.getByRole('button', { name: 'Open the demo' }))
    window.history.replaceState(null, '', await demoAddress)
  } finally {
    cleanup()
    setPageLocation(pageLocation)
  }
  renderAppRoot()
}

export { openDemoFromMenu }
