import { createBrowserHistory } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { COMPLETE_HEADING } from '@wildflowerhealthio/importer-react'
import { DEMO_LINE_TEXT } from '@wildflowerhealthio/smart-app-core'
import { openDemoFromMenu } from '@wildflowerhealthio/smart-app-react/test-helpers'
import { stubPublishedSnapshot } from '@wildflowerhealthio/synthetic-data-published-snapshot/test-helpers'
import { afterEach, expect, it, onTestFinished, vi } from 'vite-plus/test'

import { AppRoot } from './app-root.tsx'
import { harFile, stubPageBrowserApis } from './importer-app.test-helpers.ts'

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

it('should take an import to its end in the demo, with no FHIR server', async () => {
  onTestFinished(stubPageBrowserApis())
  const snapshot = stubPublishedSnapshot()
  vi.stubGlobal('fetch', snapshot.fetch)
  await openDemoFromMenu(renderAppRoot)

  expect(await screen.findByText(DEMO_LINE_TEXT, {}, { timeout: 10_000 })).not.toBeNull()
  await userEvent.upload(await screen.findByLabelText('Import file'), harFile('portal-session.har'))
  await userEvent.click(await screen.findByRole('button', { name: 'Continue with 1 file' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Import' }))

  expect(await screen.findByRole('heading', { name: COMPLETE_HEADING })).not.toBeNull()
  expect(snapshot.urlsElsewhere).toEqual([])
}, 30_000)
