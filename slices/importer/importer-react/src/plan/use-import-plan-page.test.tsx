import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { DateTime } from 'effect'
import { type JSX, type ReactNode, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { RECOGNIZED_HAR } from '../screen-fixtures.ts'
import { bundleTypes, clearRecorded, routingServer } from '../screen-server.test-helpers.ts'
import { useImportPlanPage } from './use-import-plan-page.ts'

/**
 * Covers what the screen tests cannot reach of the page hook. One Import
 * sends one transaction, whatever happens while the write is held: a
 * settings change renders the hook again, and a new `runAuthed` runs its
 * effect again with the same work. The hook is rendered under StrictMode,
 * as the page is in development.
 */

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunSmart => currentRunAuthed }
})

let currentRunAuthed: RunSmart
let queryClient: QueryClient

/** `TextEncoder` with bytes of the test's own realm, as the screen tests stub it. */
const AmbientTextEncoder = globalThis.TextEncoder
class RealmSafeTextEncoder extends AmbientTextEncoder {
  override encode(input?: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(super.encode(input))
  }
}

beforeEach(() => {
  clearRecorded()
  currentRunAuthed = routingServer({})
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('TextEncoder', RealmSafeTextEncoder)
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})

/** The hook's providers, under StrictMode. */
const strictWithQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <StrictMode>
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  </StrictMode>
)

describe('useImportPlanPage', () => {
  it('should send one transaction for one import asked, a settings change while it is in flight included', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held })
    const { result } = renderHook(useImportPlanPage, { wrapper: strictWithQueryClient })
    act(() => {
      result.current.read([
        { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
      ])
    })
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Reviewing')
    })

    // Act
    act(() => {
      result.current.importPlan()
    })
    act(() => {
      result.current.applySettings('lifelabs-pdf', {
        ...result.current.state.settings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      })
    })
    release()
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Imported')
    })

    // Assert
    expect(bundleTypes().filter((type) => type === 'transaction')).toEqual(['transaction'])
  })

  it('should send one transaction for one import asked, the effect run again with a new runAuthed while it is in flight', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const heldServer = routingServer({ transactionsHeldUntil: held })
    currentRunAuthed = heldServer
    const { result, rerender } = renderHook(useImportPlanPage, { wrapper: strictWithQueryClient })
    act(() => {
      result.current.read([
        { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
      ])
    })
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Reviewing')
    })

    // Act — the same server, behind a runner of a new identity
    act(() => {
      result.current.importPlan()
    })
    currentRunAuthed = (effect, options) => heldServer(effect, options)
    rerender()
    release()
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Imported')
    })

    // Assert
    expect(bundleTypes().filter((type) => type === 'transaction')).toEqual(['transaction'])
  })
})
