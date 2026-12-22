import { createBrowserHistory } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { stubRouteTabsBrowserApis } from '@wildflowerhealthio/react-tundraish/test-helpers'
import { Snapshot } from '@wildflowerhealthio/synthetic-data-core-js'
import { PUBLISHED_SNAPSHOT_ADDRESS } from '@wildflowerhealthio/synthetic-data-published-snapshot'
import { PUBLISHED_DEMO_PEOPLE } from '@wildflowerhealthio/synthetic-data-published-snapshot/demo-seed'
import { writeConsent } from '@wildflowerhealthio/telemetry-core'
import { DateTime, Either, Schema } from 'effect'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vite-plus/test'

import { AppRoot } from './app-root.tsx'

// The real app root, app, router and in-process FHIR server, over a small
// snapshot served where the published one is. Nothing else answers `fetch`.

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

/** The published people, each a Patient named for their key with one prescription of their own. */
const snapshotFiles = Snapshot.assemble(
  DateTime.unsafeMake('2026-09-28T12:00:00.000Z'),
  '0123456789abcdef0123456789abcdef01234567',
  [...PUBLISHED_DEMO_PEOPLE.memberKeys].map((key) => ({
    member: { key, displayName: key, summary: '' },
    resources: [
      decodeResource({ resourceType: 'Patient', id: key, name: [{ given: [key] }] }),
      decodeResource({
        resourceType: 'MedicationRequest',
        id: `${key}-prescription`,
        status: 'active',
        intent: 'order',
        subject: { reference: `Patient/${key}` },
        medicationCodeableConcept: { text: `${key}’s tablets` },
      }),
    ],
  }))
).pipe(Either.flatMap(Snapshot.filesOf), Either.getOrThrow)

const requestedUrls: string[] = []

beforeEach(() => {
  requestedUrls.length = 0
  // A returning visitor's answer, so the page is past the consent dialog.
  writeConsent(window.localStorage, {
    version: TELEMETRY_CONSENT_COPY.version,
    crashReports: false,
    performance: false,
    decidedAt: '2026-09-29T12:00:00.000Z',
  })
  vi.stubGlobal('fetch', (input: RequestInfo | URL): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input)
    requestedUrls.push(url)
    const file = snapshotFiles.find(({ path }) => `${PUBLISHED_SNAPSHOT_ADDRESS}${path}` === url)
    return Promise.resolve(
      file?._tag === 'Text' ? new Response(file.text) : new Response('', { status: 404 })
    )
  })
  return stubRouteTabsBrowserApis()
})

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
})

/** The app root on the page as it stands, over a history of its own. */
const renderAppRoot = (): void => {
  const history = createBrowserHistory()
  onTestFinished(() => {
    history.destroy()
  })
  render(<AppRoot page={{ basepath: '/', history }} />)
}

/**
 * Press "Open the demo" on the connect menu, and load the page it sends the
 * browser to: jsdom cannot go there, so the navigation is recorded and
 * followed by hand.
 */
const openTheDemoFromTheMenu = async (): Promise<void> => {
  const realLocation = window.location
  const assign = vi.fn<(url: string) => void>()
  vi.stubGlobal('location', Object.assign(new URL(realLocation.href), { assign }))
  renderAppRoot()
  await userEvent.click(screen.getByRole('button', { name: 'Open the demo' }))
  await vi.waitFor(() => {
    expect(assign).toHaveBeenCalledTimes(1)
  })
  cleanup()
  vi.stubGlobal('location', realLocation)
  window.history.replaceState(null, '', assign.mock.calls[0]?.[0])
  renderAppRoot()
}

it('should open a published person’s medications as a demo, with no FHIR server', async () => {
  await openTheDemoFromTheMenu()

  await userEvent.click(await screen.findByText('tyra', {}, { timeout: 10_000 }))

  expect(await screen.findByText('tyra’s tablets')).not.toBeNull()
  expect(screen.queryByText('warren’s tablets')).toBeNull()
  expect(window.location.pathname).toBe('/patients/tyra/medications')
  expect(requestedUrls.filter((url) => !url.startsWith(PUBLISHED_SNAPSHOT_ADDRESS))).toEqual([])
}, 30_000)
