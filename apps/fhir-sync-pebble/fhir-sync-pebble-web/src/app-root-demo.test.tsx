import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { ReturnTargetStore } from '@wildflowerhealthio/pebble-configuration'
import { openDemoFromMenu } from '@wildflowerhealthio/smart-app-react/test-helpers'
import { publishedSnapshotStub } from '@wildflowerhealthio/synthetic-data-published-snapshot/test-helpers'
import { afterEach, expect, it, vi } from 'vite-plus/test'

import { AppRoot } from './app-root.tsx'
import { RETURN_TO_STORAGE_KEY } from './config.ts'
import { NO_SAVE_IN_A_DEMO } from './patient-confirmation.tsx'

// The real app root, app and in-process FHIR server, over a small snapshot
// served where the published one is. Nothing else answers `fetch`.

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
})

const renderAppRoot = (): void => {
  render(<AppRoot />)
}

it('should show a published person as a demo, with no FHIR server and nothing to save to a watch', async () => {
  const snapshot = publishedSnapshotStub()
  vi.stubGlobal('fetch', snapshot.fetch)
  // Opened by the Pebble app, so there is somewhere a save could go.
  ReturnTargetStore.fromWebStorage(window.sessionStorage, RETURN_TO_STORAGE_KEY).rememberFrom(
    new URL('https://app.example/?return_to=pebblejs://close%23')
  )

  await openDemoFromMenu(renderAppRoot)
  await userEvent.click(
    await screen.findByRole('button', { name: 'Select a Patient' }, { timeout: 10_000 })
  )
  await userEvent.click(screen.getByRole('option', { name: /tyra/ }))

  expect(screen.getByText('Patient id')).toBeDefined()
  expect(screen.getByText(NO_SAVE_IN_A_DEMO)).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Save to watch' })).toBeNull()
  expect(snapshot.urlsElsewhere).toEqual([])
}, 30_000)
