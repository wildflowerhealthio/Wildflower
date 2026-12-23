import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { openDemoFromMenu } from '@wildflowerhealthio/smart-app-react/test-helpers'
import { publishedSnapshotStub } from '@wildflowerhealthio/synthetic-data-published-snapshot/test-helpers'
import { afterEach, expect, it, vi } from 'vite-plus/test'

import { AppRoot } from './app-root.tsx'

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

it('should open a chat about a published person as a demo, with no FHIR server', async () => {
  const snapshot = publishedSnapshotStub()
  vi.stubGlobal('fetch', snapshot.fetch)

  await openDemoFromMenu(renderAppRoot)
  fireEvent.click(await screen.findByRole('button', { name: /tyra/ }, { timeout: 10_000 }))

  expect(await screen.findByLabelText('Claude API key')).toBeDefined()
  expect(screen.getByText(/^tyra/)).toBeDefined()
  expect(snapshot.urlsElsewhere).toEqual([])
}, 30_000)
