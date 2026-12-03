import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type * as ImporterCore from '@wildflowerhealthio/importer-core'
import { DateTime, Option } from 'effect'
import { type JSX, type ReactNode, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vite-plus/test'

import { SERVER_RESOURCES_QUERY_KEY, SOURCE_FILES_QUERY_KEY } from '../queries/keys.ts'
import { RECOGNIZED_HAR } from '../screen-fixtures.ts'
import { bundleTypes, clearRecorded, routingServer } from '../screen-server.test-helpers.ts'
import { useImportPlanPage } from './use-import-plan-page.ts'

/**
 * Covers what the screen tests cannot reach of the page hook. One Import
 * sends one transaction, whatever happens while the write is held: a
 * settings change renders the hook again, and a new `runAuthed` keeps the
 * machine. One pick runs one read. A runner that rejects ends a read at
 * Failed and takes a write back to Reviewing as `Unanswered`. A write,
 * answered or not, invalidates the source files and the stored records. A
 * delivery that fails is logged. The hook is rendered under StrictMode, as
 * the page is in development.
 */

/** Whether the import's apply throws, for the test of a failed delivery. */
const applyThrows = vi.hoisted(() => ({ on: false }))

vi.mock('@wildflowerhealthio/importer-core', async (importOriginal) => {
  const actual = await importOriginal<typeof ImporterCore>()
  return {
    ...actual,
    ImportMachine: {
      ...actual.ImportMachine,
      apply: (
        state: ImporterCore.ImportMachine.State,
        event: ImporterCore.ImportMachine.Event
      ): ImporterCore.ImportMachine.Applied => {
        if (applyThrows.on) throw new Error('The apply broke')
        return actual.ImportMachine.apply(state, event)
      },
    },
  }
})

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
  applyThrows.on = false
  currentRunAuthed = routingServer({})
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('TextEncoder', RealmSafeTextEncoder)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  queryClient.clear()
  vi.unstubAllGlobals()
})

/** The hook's providers, under StrictMode. */
const strictWithQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <StrictMode>
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  </StrictMode>
)

/** A runner that rejects every effect it is given. */
const rejectingRunner: RunSmart = () => Promise.reject(new Error('The runner is down'))

/** The query keys `invalidate` was asked to invalidate, in order. */
const invalidatedKeys = (
  invalidate: MockInstance<QueryClient['invalidateQueries']>
): readonly unknown[] => invalidate.mock.calls.map(([filters]) => filters?.queryKey)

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
      expect(result.current.state.phase._tag).toBe('Done')
    })

    // Assert
    expect(bundleTypes().filter((type) => type === 'transaction')).toEqual(['transaction'])
  })

  it('should send one transaction for one import asked, a new runAuthed while it is in flight included', async () => {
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
      expect(result.current.state.phase._tag).toBe('Done')
    })

    // Assert
    expect(bundleTypes().filter((type) => type === 'transaction')).toEqual(['transaction'])
  })

  it('should run one read for one pick', async () => {
    // Arrange — a runner that counts the side effects it runs
    const server = routingServer({})
    let runs = 0
    currentRunAuthed = (effect, options) => {
      runs += 1
      return server(effect, options)
    }
    const { result } = renderHook(useImportPlanPage, { wrapper: strictWithQueryClient })

    // Act
    act(() => {
      result.current.read([
        { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
      ])
    })
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Reviewing')
    })

    // Assert — the read, then the match
    expect(runs).toBe(2)
  })

  it('should end the read at Failed when the runner rejects it', async () => {
    // Arrange
    currentRunAuthed = rejectingRunner
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const { result } = renderHook(useImportPlanPage, { wrapper: strictWithQueryClient })

    // Act
    act(() => {
      result.current.read([
        { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
      ])
    })

    // Assert
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Failed')
    })
    expect(invalidatedKeys(invalidate)).toEqual([])
  })

  it('should take the write back to Reviewing as Unanswered and invalidate the queries when the runner rejects it', async () => {
    // Arrange
    const { result, rerender } = renderHook(useImportPlanPage, { wrapper: strictWithQueryClient })
    act(() => {
      result.current.read([
        { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
      ])
    })
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Reviewing')
    })
    currentRunAuthed = rejectingRunner
    rerender()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    act(() => {
      result.current.importPlan()
    })

    // Assert
    await waitFor(() => {
      expect(invalidatedKeys(invalidate)).toEqual([
        SOURCE_FILES_QUERY_KEY,
        SERVER_RESOURCES_QUERY_KEY,
      ])
    })
    const { phase } = result.current.state
    expect(
      phase._tag === 'Reviewing'
        ? phase.lastWriteFailure.pipe(
            Option.map(({ _tag }) => _tag),
            Option.getOrNull
          )
        : phase._tag
    ).toBe('Unanswered')
  })

  it('should invalidate the queries when the write is answered', async () => {
    // Arrange
    const { result } = renderHook(useImportPlanPage, { wrapper: strictWithQueryClient })
    act(() => {
      result.current.read([
        { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
      ])
    })
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Reviewing')
    })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    act(() => {
      result.current.importPlan()
    })
    await waitFor(() => {
      expect(result.current.state.phase._tag).toBe('Done')
    })

    // Assert
    expect(invalidatedKeys(invalidate)).toEqual([
      SOURCE_FILES_QUERY_KEY,
      SERVER_RESOURCES_QUERY_KEY,
    ])
  })
  it('should log a delivery the import could not take', async () => {
    // Arrange — the default logger writes to the console
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { result } = renderHook(useImportPlanPage, { wrapper: strictWithQueryClient })
    applyThrows.on = true

    // Act
    act(() => {
      result.current.startOver()
    })

    // Assert
    await waitFor(() => {
      expect(
        log.mock.calls.some((args) =>
          args.some((arg) => String(arg).includes('The import could not take the event'))
        )
      ).toBe(true)
    })
  })
})
