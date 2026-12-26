import { createBrowserHistory } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { COMPLETE_HEADING } from '@wildflowerhealthio/importer-react'
import { DEMO_COPY } from '@wildflowerhealthio/smart-app-core'
import {
  openDemoFromMenu,
  openEmptyServerFromMenu,
} from '@wildflowerhealthio/smart-app-react/test-helpers'
import { publishedSnapshotStub } from '@wildflowerhealthio/synthetic-data-published-snapshot/test-helpers'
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

/** Choose `file` from the device and continue to its import plan. */
const planImportOf = async (file: File): Promise<void> => {
  await userEvent.upload(await screen.findByLabelText('Import file'), file)
  await userEvent.click(await screen.findByRole('button', { name: 'Continue with 1 file' }))
}

it('should take an import to its end in the demo, with no FHIR server', async () => {
  onTestFinished(stubPageBrowserApis())
  const snapshot = publishedSnapshotStub()
  vi.stubGlobal('fetch', snapshot.fetch)
  await openDemoFromMenu(renderAppRoot)

  expect(await screen.findByText(DEMO_COPY.lineText, {}, { timeout: 10_000 })).not.toBeNull()
  await planImportOf(harFile('portal-session.har'))
  await userEvent.click(await screen.findByRole('button', { name: 'Import' }))

  expect(await screen.findByRole('heading', { name: COMPLETE_HEADING })).not.toBeNull()
  expect(snapshot.urlsElsewhere).toEqual([])
}, 30_000)

it('should import into the empty server, and meet those records when the same file is chosen again', async () => {
  onTestFinished(stubPageBrowserApis())
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  await openEmptyServerFromMenu(renderAppRoot)

  // Nothing is there before the first import.
  expect(
    await screen.findByText(
      'No source files have been uploaded to the FHIR server.',
      {},
      { timeout: 10_000 }
    )
  ).not.toBeNull()

  await planImportOf(harFile('portal-session.har'))
  await userEvent.click(await screen.findByRole('button', { name: 'Import' }))
  expect(await screen.findByRole('heading', { name: COMPLETE_HEADING })).not.toBeNull()
  expect(document.body.textContent).toContain('4 new, 0 updated, 0 linked')

  await userEvent.click(screen.getByRole('button', { name: 'Import more files' }))
  await planImportOf(harFile('portal-session.har'))
  expect(await screen.findByText('4 records · 4 linked')).not.toBeNull()
  expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()

  expect(fetch).not.toHaveBeenCalled()
}, 30_000)
