import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  openDemoFromMenu,
  openEmptyServerFromMenu,
} from '@wildflowerhealthio/smart-app-react/test-helpers'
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

it.each([
  {
    server: 'the demo, which holds them already',
    openFromMenu: openDemoFromMenu,
    loaded: '200 OK · 4 resources',
  },
  {
    server: 'the empty server',
    openFromMenu: openEmptyServerFromMenu,
    loaded: '201 Created · 4 resources',
  },
])(
  'should load the published people into $server, with no FHIR server',
  async ({ openFromMenu, loaded }) => {
    const snapshot = publishedSnapshotStub()
    vi.stubGlobal('fetch', snapshot.fetch)

    await openFromMenu(renderAppRoot)
    await userEvent.click(
      await screen.findByRole('button', { name: /^Load \d/ }, { timeout: 10_000 })
    )

    expect(await screen.findByText(loaded)).toBeDefined()
    expect(snapshot.urlsElsewhere).toEqual([])
  },
  30_000
)
