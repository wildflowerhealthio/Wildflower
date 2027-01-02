import { createBrowserHistory } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { stubRouteTabsBrowserApis } from '@wildflowerhealthio/react-tundraish/test-helpers'
import { openDemoFromMenu } from '@wildflowerhealthio/smart-app-react/test-helpers'
import { publishedSnapshotStub } from '@wildflowerhealthio/synthetic-data-published-snapshot/test-helpers'
import { afterEach, expect, it, onTestFinished, vi } from 'vite-plus/test'

import { AppRoot } from './app-root.tsx'
import {
  stubDialogBrowserApis,
  submitWorkoutWithSetsNotEntered,
} from './strength-app.test-helpers.ts'

// The real app root, app and in-process FHIR server, over a small snapshot
// served where the published one is. Nothing else answers `fetch`.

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

it('should start a program and submit a workout for a published person as a demo, with no FHIR server', async () => {
  onTestFinished(stubRouteTabsBrowserApis())
  onTestFinished(stubDialogBrowserApis())
  const snapshot = publishedSnapshotStub()
  vi.stubGlobal('fetch', snapshot.fetch)

  await openDemoFromMenu(renderAppRoot)
  await userEvent.click(await screen.findByRole('button', { name: /tyra/ }, { timeout: 10_000 }))
  await userEvent.click(await screen.findByRole('button', { name: 'Start program' }))
  await screen.findByRole('heading', { name: 'Workout A' })
  await userEvent.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))
  await submitWorkoutWithSetsNotEntered(userEvent.setup())

  expect(await screen.findByRole('button', { name: 'Next workout' })).toBeDefined()
  expect(snapshot.urlsElsewhere).toEqual([])
}, 30_000)
