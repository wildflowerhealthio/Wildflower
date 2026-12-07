import { HttpClient } from '@effect/platform'
import { cleanup, screen } from '@testing-library/react'
import type * as ImporterReact from '@wildflowerhealthio/importer-react'
import type * as TelemetryWeb from '@wildflowerhealthio/telemetry-web'
import { Effect, Layer } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { pageAt, renderImporterApp, stubPageBrowserApis } from '../../importer-app.test-helpers.ts'

/**
 * Covers the Import tab's own error boundary: a screen that throws shows
 * the error view inside the page, and the throw is reported.
 */

/** The error the stubbed screen throws as it renders. */
const SCREEN_BROKE = new Error('The screen broke')

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }))

vi.mock('@wildflowerhealthio/importer-react', async (importOriginal) => ({
  ...(await importOriginal<typeof ImporterReact>()),
  ImporterScreen: (): never => {
    throw SCREEN_BROKE
  },
}))

vi.mock('@wildflowerhealthio/telemetry-web', async (importOriginal) => {
  const actual = await importOriginal<typeof TelemetryWeb>()
  return { ...actual, Sentry: { ...actual.Sentry, captureException } }
})

/** A FHIR server no request reaches: the stubbed screen reads nothing. */
const unreachedServer: Layer.Layer<HttpClient.HttpClient> = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die('The stubbed screen sends no request'))
)

beforeEach(() => {
  captureException.mockClear()
  // React logs what a boundary catches.
  vi.spyOn(console, 'error').mockImplementation(() => {})
  return stubPageBrowserApis()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('the Import tab', () => {
  it('should show the error view under the page’s heading and report the error when the screen throws', async () => {
    // Act
    renderImporterApp(pageAt('import'), {
      fhirBaseUrl: 'http://127.0.0.1:8080',
      accessToken: 'tok-abc',
      transport: unreachedServer,
    })
    const errorTitle = await screen.findByRole('heading', { name: 'Something went wrong' })

    // Assert
    expect({
      errorTitleLevel: errorTitle.tagName,
      pageHeading: screen.getByRole('heading', { level: 1 }).textContent,
      reported: captureException.mock.calls.map(([error]: readonly unknown[]) => error),
    }).toEqual({ errorTitleLevel: 'H2', pageHeading: 'Importer', reported: [SCREEN_BROKE] })
  })
})
