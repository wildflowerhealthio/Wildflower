import { createBrowserHistory } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { stubRouteTabsBrowserApis } from '@wildflowerhealthio/react-tundraish/test-helpers'
import {
  openDemoFromMenu,
  openEmptyServerFromMenu,
} from '@wildflowerhealthio/smart-app-react/test-helpers'
import { publishedSnapshotStub } from '@wildflowerhealthio/synthetic-data-published-snapshot/test-helpers'
import { afterEach, expect, it, onTestFinished, vi } from 'vite-plus/test'

import { AppRoot } from './app-root.tsx'

// The real app root, app, router and in-process FHIR server, over a small
// snapshot served where the published one is. Nothing else answers `fetch`.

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

it('should open a published person’s medications as a demo, with no FHIR server', async () => {
  onTestFinished(stubRouteTabsBrowserApis())
  const snapshot = publishedSnapshotStub((key) => [
    {
      resourceType: 'MedicationRequest',
      id: `${key}-prescription`,
      status: 'active',
      intent: 'order',
      subject: { reference: `Patient/${key}` },
      medicationCodeableConcept: { text: `${key}’s tablets` },
    },
  ])
  vi.stubGlobal('fetch', snapshot.fetch)
  await openDemoFromMenu(renderAppRoot)

  await userEvent.click(await screen.findByText('tyra', {}, { timeout: 10_000 }))

  expect(await screen.findByText('tyra’s tablets')).not.toBeNull()
  expect(screen.queryByText('warren’s tablets')).toBeNull()
  expect(window.location.pathname).toBe('/patients/tyra/medications')
  expect(snapshot.urlsElsewhere).toEqual([])
}, 30_000)

it('should have no patients to pick on the empty server', async () => {
  onTestFinished(stubRouteTabsBrowserApis())
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  await openEmptyServerFromMenu(renderAppRoot)

  expect(
    await screen.findByText('No patients on this server.', {}, { timeout: 10_000 })
  ).not.toBeNull()
  expect(fetch).not.toHaveBeenCalled()
}, 30_000)
