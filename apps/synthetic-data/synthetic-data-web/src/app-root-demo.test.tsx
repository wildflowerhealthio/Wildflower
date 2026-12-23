import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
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

it('should load the published people into an empty demo, with no FHIR server', async () => {
  const snapshot = publishedSnapshotStub()
  vi.stubGlobal('fetch', snapshot.fetch)

  await openDemoFromMenu(renderAppRoot)
  await userEvent.click(
    await screen.findByRole('button', { name: /^Load \d/ }, { timeout: 10_000 })
  )

  expect(await screen.findByText('201 Created · 4 resources')).toBeDefined()
  expect(snapshot.urlsElsewhere).toEqual([])
}, 30_000)
