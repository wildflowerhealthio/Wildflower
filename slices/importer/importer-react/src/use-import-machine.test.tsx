import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, type RenderHookResult, waitFor } from '@testing-library/react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { RecordChoice, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import type * as ImporterCoreImportMachine from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Option } from 'effect'
import { Component, type JSX, type ReactNode, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vite-plus/test'

import { SERVER_RESOURCES_QUERY_KEY, SOURCE_FILES_QUERY_KEY } from './queries/keys.ts'
import { RECOGNIZED_HAR } from './screen-fixtures.ts'
import { bundleTypes, clearRecorded, routingServer } from './screen-server.test-helpers.ts'
import { type ImportActions, useImportMachine } from './use-import-machine.ts'

/**
 * Covers what the screen tests cannot reach of `useImportMachine`. The
 * actions are one object through a choice, a settings change, a read again
 * and an import. An edit lands on the record under its key, and is taken
 * away again. A new `runAuthed` keeps the machine, and the next action
 * runs its side effects through it; a write in flight sends one
 * transaction whatever runner the next render brings. A new query client
 * is the one a write started after it invalidates. One pick runs one read.
 * A runner that rejects is logged, ends a read at Failed, leaves a read
 * again at Reviewing with the review as it was, and takes a write back to
 * Reviewing as `Unanswered`. A write, answered or not, invalidates the
 * source-file list and the server records. When the hook unmounts, a read
 * in flight is aborted and no search follows it, and a write in flight
 * lands and invalidates the queries.
 * A delivery that dies is logged, and the hook's render throws what it
 * died of to the nearest error boundary. The hook is rendered under
 * StrictMode, as the screen is in development.
 */

/** Whether the import's apply throws, for the test of a delivery that dies. */
const applyThrows = vi.hoisted(() => ({ on: false }))

vi.mock('@wildflowerhealthio/importer-core/import-machine', async (importOriginal) => {
  const actual = await importOriginal<typeof ImporterCoreImportMachine>()
  return {
    ...actual,
    ImportMachine: {
      ...actual.ImportMachine,
      apply: ({
        state,
        event,
      }: {
        readonly state: ImporterCoreImportMachine.ImportMachine.State
        readonly event: ImporterCoreImportMachine.ImportMachine.Event
      }): ImporterCoreImportMachine.ImportMachine.Transition => {
        if (applyThrows.on) throw new Error('The apply broke')
        return actual.ImportMachine.apply({ state, event })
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

/** The hook's providers, under StrictMode, over the query client the test holds at each render. */
const strictWithQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <StrictMode>
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  </StrictMode>
)

/** An error boundary that hands what it catches to `onCatch` and then shows nothing. */
class CatchingBoundary extends Component<
  { readonly onCatch: (error: unknown) => void; readonly children: ReactNode },
  { readonly hasCaught: boolean }
> {
  override state = { hasCaught: false }

  static getDerivedStateFromError(): { readonly hasCaught: boolean } {
    return { hasCaught: true }
  }

  override componentDidCatch(error: unknown): void {
    this.props.onCatch(error)
  }

  override render(): ReactNode {
    return this.state.hasCaught ? null : this.props.children
  }
}

/** The error every effect given to {@link rejectingRunner} is rejected with. */
const RUNNER_DOWN = new Error('The runner is down')

/** How long a test waits, once every run has settled, for a side effect that should not start. */
const QUIET_PERIOD_MS = 50

/** A runner that rejects every effect it is given. */
const rejectingRunner: RunSmart = () => Promise.reject(RUNNER_DOWN)

/** The recognized HAR, as one pick. */
const harPicks = (): readonly PickedFile.NamedBytes[] => [
  {
    fileName: 'portal-session.har',
    bytes: new TextEncoder().encode(RECOGNIZED_HAR),
    lastModified: Option.none(),
  },
]

/** The query keys `invalidate` was asked to invalidate, in order. */
const invalidatedKeys = (
  invalidate: MockInstance<QueryClient['invalidateQueries']>
): readonly unknown[] => invalidate.mock.calls.map(([filters]) => filters?.queryKey)

/** The hook rendered, its import under review after reading the recognized HAR. */
const renderReviewing = async (): Promise<
  RenderHookResult<ReturnType<typeof useImportMachine>, unknown>
> => {
  const rendered = renderHook(useImportMachine, { wrapper: strictWithQueryClient })
  act(() => {
    rendered.result.current.actions.pickFiles(harPicks())
  })
  await waitFor(() => {
    expect(rendered.result.current.state._tag).toBe('Reviewing')
  })
  return rendered
}

describe('useImportMachine', () => {
  it('should give one actions object through a choice, a settings change, a read again and an import', async () => {
    // Arrange
    const actionsSeen = new Set<ImportActions>()
    const { result } = renderHook(
      () => {
        const importMachine = useImportMachine()
        actionsSeen.add(importMachine.actions)
        return importMachine
      },
      { wrapper: strictWithQueryClient }
    )
    /** The review the Reviewing phase holds, or `None` at any other phase or while the batch is read again. */
    const settledReview = (): Option.Option<Review> => {
      const { state } = result.current
      return state._tag === 'Reviewing' && Option.isNone(state.readAgain)
        ? Option.some(state.reviewing.review)
        : Option.none()
    }
    /** Wait until the phase holds a review other than `before`, no read again under way. */
    const settledOtherThan = async (before: Option.Option<Review>): Promise<void> => {
      await waitFor(() => {
        expect(
          Option.exists(
            settledReview(),
            (settled) => !Option.exists(before, (earlier) => earlier === settled)
          )
        ).toBe(true)
      })
    }
    act(() => {
      result.current.actions.pickFiles(harPicks())
    })
    await settledOtherThan(Option.none())
    const [firstEntry] = Option.getOrThrow(settledReview()).plan.entries
    if (firstEntry === undefined) throw new Error('The plan has an entry')

    // Act — each lands before the next
    const beforeChoice = settledReview()
    act(() => {
      void result.current.actions.makeChoice(
        [RecordKeyed.keyOf(firstEntry)],
        RecordChoice.DontAdd()
      )
    })
    await settledOtherThan(beforeChoice)
    const beforeSettings = settledReview()
    const [capture] = Option.getOrThrow(beforeSettings).fileSets
    if (capture === undefined) throw new Error('The batch has a file set')
    if (capture.format !== 'har') throw new Error("The batch's file set is a HAR capture")
    // A HAR capture's settings are `null`, those it was read under, so nothing is read again.
    act(() => {
      result.current.actions.changeSettings('har', [capture.id], null)
    })
    const beforeReadAgain = settledReview()
    act(() => {
      result.current.actions.askToReadAgain()
    })
    await settledOtherThan(beforeReadAgain)
    act(() => {
      result.current.actions.askToWrite()
    })
    await waitFor(() => {
      expect(result.current.state._tag).toBe('Done')
    })

    // Assert
    expect(actionsSeen.size).toBe(1)
  })

  it('should put a reviewer’s edit on the record under its key, and take it away again', async () => {
    // Arrange
    const { result } = await renderReviewing()
    /** The edit of each entry of the plan under review. */
    const edits = (): readonly Option.Option<unknown>[] => {
      const { state } = result.current
      return state._tag === 'Reviewing'
        ? state.reviewing.review.plan.entries.map(({ edit }) => edit)
        : []
    }
    const [first, ...rest] = Option.getOrThrow(
      Option.liftPredicate(result.current.state, (state) => state._tag === 'Reviewing')
    ).reviewing.review.plan.entries
    if (first === undefined) throw new Error('The plan has an entry')
    const edit = Option.some(first.record.resource)

    // Act
    act(() => {
      result.current.actions.setRecordEdit(RecordKeyed.keyOf(first), edit)
    })
    await waitFor(() => {
      expect(edits().some(Option.isSome)).toBe(true)
    })
    const edited = edits()
    act(() => {
      result.current.actions.setRecordEdit(RecordKeyed.keyOf(first), Option.none())
    })
    await waitFor(() => {
      expect(edits().some(Option.isSome)).toBe(false)
    })

    // Assert — only that record was edited, to the edit given
    expect(edited).toEqual([edit, ...rest.map(() => Option.none())])
  })

  it('should send one transaction for one write asked, a new runAuthed while it is in flight included', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const heldServer = routingServer({ transactionsHeldUntil: held })
    currentRunAuthed = heldServer
    const { result, rerender } = await renderReviewing()

    // Act — the same server, behind a runner of a new identity
    act(() => {
      result.current.actions.askToWrite()
    })
    currentRunAuthed = (effect, options) => heldServer(effect, options)
    rerender()
    release()
    await waitFor(() => {
      expect(result.current.state._tag).toBe('Done')
    })

    // Assert
    expect(bundleTypes().filter((type) => type === 'transaction')).toEqual(['transaction'])
  })

  it('should keep the machine and run the next action’s side effects through a new runAuthed', async () => {
    // Arrange — the same server, behind a runner of a new identity that counts its runs
    const { result, rerender } = await renderReviewing()
    const server = currentRunAuthed
    let runs = 0
    currentRunAuthed = (effect, options) => {
      runs += 1
      return server(effect, options)
    }
    rerender()

    // Act
    act(() => {
      result.current.actions.askToWrite()
    })
    await waitFor(() => {
      expect(result.current.state._tag).toBe('Done')
    })

    // Assert — the write
    expect(runs).toBe(1)
  })

  it('should invalidate the queries on the query client of the render whose action started the write', async () => {
    // Arrange — a query client of a new identity, brought by a render
    const { result, rerender } = await renderReviewing()
    const first = vi.spyOn(queryClient, 'invalidateQueries')
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const second = vi.spyOn(queryClient, 'invalidateQueries')
    rerender()

    // Act
    act(() => {
      result.current.actions.askToWrite()
    })
    await waitFor(() => {
      expect(result.current.state._tag).toBe('Done')
    })

    // Assert
    expect({ first: invalidatedKeys(first), second: invalidatedKeys(second) }).toEqual({
      first: [],
      second: [SOURCE_FILES_QUERY_KEY, SERVER_RESOURCES_QUERY_KEY],
    })
  })

  it('should run one read for one pick', async () => {
    // Arrange — a runner that counts the side effects it runs
    const server = routingServer({})
    let runs = 0
    currentRunAuthed = (effect, options) => {
      runs += 1
      return server(effect, options)
    }

    // Act
    await renderReviewing()

    // Assert — the read, then the match
    expect(runs).toBe(2)
  })

  it('should run no search after a read the unmount interrupted', async () => {
    // Arrange — a runner that starts no run until released, then runs it with the signal it was given
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const server = routingServer({})
    const runs: Promise<unknown>[] = []
    currentRunAuthed = (effect, options) => {
      const run = held.then(() => server(effect, options))
      runs.push(run)
      return run
    }
    const { result, unmount } = renderHook(useImportMachine, { wrapper: strictWithQueryClient })
    act(() => {
      result.current.actions.pickFiles(harPicks())
    })
    await waitFor(() => {
      expect(runs.length).toBe(1)
    })

    // Act
    unmount()
    release()
    const settledRuns = await Promise.allSettled(runs)
    await new Promise((resolve) => setTimeout(resolve, QUIET_PERIOD_MS))

    // Assert — the read, stopped by its aborted signal, and no search after it
    expect({ runs: runs.length, readEnded: settledRuns.map(({ status }) => status) }).toEqual({
      runs: 1,
      readEnded: ['rejected'],
    })
  })

  it('should land a write in flight at the unmount and invalidate the queries', async () => {
    // Arrange — under review, then a runner that starts no run until released
    const { result, rerender, unmount } = await renderReviewing()
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const server = currentRunAuthed
    let runs = 0
    currentRunAuthed = (effect, options) => {
      runs += 1
      return held.then(() => server(effect, options))
    }
    rerender()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    act(() => {
      result.current.actions.askToWrite()
    })
    await waitFor(() => {
      expect(runs).toBe(1)
    })

    // Act
    unmount()
    release()

    // Assert
    await waitFor(() => {
      expect(invalidatedKeys(invalidate)).toEqual([
        SOURCE_FILES_QUERY_KEY,
        SERVER_RESOURCES_QUERY_KEY,
      ])
    })
    expect(bundleTypes().filter((type) => type === 'transaction')).toEqual(['transaction'])
  })

  it('should log the rejection when the runner rejects a side effect', async () => {
    // Arrange — the default logger writes to the console
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    currentRunAuthed = rejectingRunner
    const { result } = renderHook(useImportMachine, { wrapper: strictWithQueryClient })

    // Act
    act(() => {
      result.current.actions.pickFiles(harPicks())
    })

    // Assert
    await waitFor(() => {
      expect(
        log.mock.calls.some(
          (args) =>
            args.some((arg) =>
              String(arg).includes("A side effect's run through the authed runner was rejected")
            ) && args.some((arg) => String(arg).includes(RUNNER_DOWN.message))
        )
      ).toBe(true)
    })
  })

  it('should end the read at Failed when the runner rejects it', async () => {
    // Arrange
    currentRunAuthed = rejectingRunner
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const { result } = renderHook(useImportMachine, { wrapper: strictWithQueryClient })

    // Act
    act(() => {
      result.current.actions.pickFiles(harPicks())
    })

    // Assert
    await waitFor(() => {
      expect(result.current.state._tag).toBe('Failed')
    })
    expect(invalidatedKeys(invalidate)).toEqual([])
  })

  it('should leave the import at Reviewing with the review as it was when the runner rejects a read again', async () => {
    // Arrange
    const { result, rerender } = await renderReviewing()
    const { state: before } = result.current
    let rejected = false
    currentRunAuthed = (effect, options) => {
      rejected = true
      return rejectingRunner(effect, options)
    }
    rerender()

    // Act
    act(() => {
      result.current.actions.askToReadAgain()
    })

    // Assert — the read again was rejected, then ended
    await waitFor(() => {
      const { state } = result.current
      expect(rejected && state._tag === 'Reviewing' && Option.isNone(state.readAgain)).toBe(true)
    })
    const { state: after } = result.current
    expect({
      phase: after._tag,
      sameReview:
        before._tag === 'Reviewing' &&
        after._tag === 'Reviewing' &&
        after.reviewing.review === before.reviewing.review,
      choicesNotCarriedOver:
        after._tag === 'Reviewing' ? after.reviewing.choicesNotCarriedOver : null,
    }).toEqual({ phase: 'Reviewing', sameReview: true, choicesNotCarriedOver: [] })
  })

  it('should take the write back to Reviewing as Unanswered and invalidate the queries when the runner rejects it', async () => {
    // Arrange
    const { result, rerender } = await renderReviewing()
    currentRunAuthed = rejectingRunner
    rerender()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    act(() => {
      result.current.actions.askToWrite()
    })

    // Assert
    await waitFor(() => {
      expect(invalidatedKeys(invalidate)).toEqual([
        SOURCE_FILES_QUERY_KEY,
        SERVER_RESOURCES_QUERY_KEY,
      ])
    })
    const { state } = result.current
    expect(
      state._tag === 'Reviewing'
        ? state.lastWriteFailure.pipe(
            Option.map(({ _tag }) => _tag),
            Option.getOrNull
          )
        : state._tag
    ).toBe('Unanswered')
  })

  it('should invalidate the queries when the write is answered', async () => {
    // Arrange
    const { result } = await renderReviewing()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    act(() => {
      result.current.actions.askToWrite()
    })
    await waitFor(() => {
      expect(result.current.state._tag).toBe('Done')
    })

    // Assert
    expect(invalidatedKeys(invalidate)).toEqual([
      SOURCE_FILES_QUERY_KEY,
      SERVER_RESOURCES_QUERY_KEY,
    ])
  })

  it('should log a delivery that dies and throw what it died of to the nearest error boundary', async () => {
    // Arrange — the default logger writes to the console, and React reports what a boundary catches there
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const caught: unknown[] = []
    /** The hook's providers inside an error boundary that holds what it catches. */
    const strictCatching = ({ children }: { readonly children: ReactNode }): JSX.Element => (
      <CatchingBoundary onCatch={(error) => caught.push(error)}>
        {strictWithQueryClient({ children })}
      </CatchingBoundary>
    )
    const { result } = renderHook(useImportMachine, { wrapper: strictCatching })
    applyThrows.on = true

    // Act
    act(() => {
      result.current.actions.startOver()
    })
    await waitFor(() => {
      expect(caught.length).toBeGreaterThan(0)
    })

    // Assert
    expect({
      caught: caught.map((error) => (error instanceof Error ? error.message : error)),
      isLogged: log.mock.calls.some((args) =>
        args.some((arg) => String(arg).includes('The import could not take the event'))
      ),
    }).toEqual({ caught: ['The apply broke'], isLogged: true })
  })
})
