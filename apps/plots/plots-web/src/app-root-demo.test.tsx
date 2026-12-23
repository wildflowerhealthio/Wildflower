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

it('should chart a published person’s lab results as a demo, with no FHIR server', async () => {
  const snapshot = publishedSnapshotStub((key) => [
    {
      resourceType: 'Observation',
      id: `${key}-glucose`,
      status: 'final',
      category: [
        {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/observation-category',
              code: 'laboratory',
            },
          ],
        },
      ],
      code: { text: `${key}’s glucose` },
      subject: { reference: `Patient/${key}` },
      effectiveDateTime: '2026-09-01T08:00:00Z',
      valueQuantity: { value: 5.4, unit: 'mmol/L' },
    },
  ])
  vi.stubGlobal('fetch', snapshot.fetch)

  await openDemoFromMenu(renderAppRoot)
  fireEvent.click(await screen.findByRole('button', { name: /tyra/ }, { timeout: 10_000 }))

  fireEvent.click(await screen.findByRole('checkbox', { name: /^tyra’s glucose/ }))

  expect(document.querySelector('svg > g[aria-label="line"]')).not.toBeNull()
  expect(screen.queryByRole('checkbox', { name: /^warren’s glucose/ })).toBeNull()
  expect(snapshot.urlsElsewhere).toEqual([])
}, 30_000)
