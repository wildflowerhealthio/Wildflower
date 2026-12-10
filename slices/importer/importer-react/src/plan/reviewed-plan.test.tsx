// oxlint-disable import/max-dependencies -- the test renders the review under the import's own machine and its actions, against a stub server, and counts the memoised renders
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { makeDicomSettings } from '@wildflowerhealthio/dicom-importer-core'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { FileSet } from '@wildflowerhealthio/importer-core/domain'
import { PlanEntry, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, DateTime, Match, Option } from 'effect'
import { type JSX, StrictMode } from 'react'
import type * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { dicomPick, RECOGNIZED_HAR } from '../screen-fixtures.ts'
import { clearRecorded, routingServer } from '../screen-server.test-helpers.ts'
import { useImportMachine } from '../use-import-machine.ts'
import { ImportActionsContext } from './import-actions-context.ts'
import { rendersOfEveryMemoised } from './render-counts.test-helpers.ts'
import { ReviewedPlan } from './reviewed-plan.tsx'
import { READING_AGAIN_MESSAGE, settingsNotAppliedMessage } from './wording/plan-text.ts'

/**
 * Covers `ReviewedPlan`, under `useImportMachine`, as the screen renders it.
 * The page shows the review the phase holds. A settings change at
 * Reviewing, and the moves from Reviewing to Writing to Done, keep the same
 * review. A choice gives a new one. At Writing, the settings are never
 * shown as read again. Neither a settings change at Reviewing nor an import
 * asked renders a row of the plan, or any other memoised component, again.
 */

vi.mock('react', async (importOriginal) => {
  const { withCountedMemo } = await import('./render-counts.test-helpers.ts')
  return withCountedMemo(await importOriginal<typeof React>())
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
  currentRunAuthed = routingServer({})
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('TextEncoder', RealmSafeTextEncoder)
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})

/** What `useImportMachine` gives on one render. */
type ImportOnScreen = ReturnType<typeof useImportMachine>

/**
 * `useImportMachine` with `ReviewedPlan` under it, under the hook's actions,
 * rendered as the screen renders it, under StrictMode. `pages` gets the hook's answer on every
 * render. It gives a function that renders it again.
 */
const renderPage = (pages: ImportOnScreen[]): (() => void) => {
  const Page = (): JSX.Element => {
    const page = useImportMachine()
    pages.push(page)
    const { phase } = page.state
    return (
      <div>
        {phase._tag === 'Reviewing' || phase._tag === 'Writing' || phase._tag === 'Done' ? (
          <ImportActionsContext value={page.actions}>
            <ReviewedPlan phase={phase} onImportMoreFiles={page.actions.startOver} />
          </ImportActionsContext>
        ) : null}
      </div>
    )
  }
  const tree = (): JSX.Element => (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Page />
      </QueryClientProvider>
    </StrictMode>
  )
  const { rerender } = render(tree())
  return () => {
    rerender(tree())
  }
}

/** The name the DICOM study's one file is picked under. */
const STUDY_FILE_NAME = 'study.dcm'

/** What the page says when the study's settings were set and not applied, with no read again's failure. */
const STUDY_NOT_APPLIED = settingsNotAppliedMessage(
  [{ formatTitle: 'DICOM image', fileNames: STUDY_FILE_NAME }],
  Option.none()
)

/** The last answer of `useImportMachine`. */
const lastOf = (pages: readonly ImportOnScreen[]): ImportOnScreen =>
  Option.getOrThrowWith(Arr.last(pages), () => new Error('The page has not rendered'))

/** The review the last answer of `useImportMachine` holds; `None` at a phase that holds none. */
const reviewIn = (pages: readonly ImportOnScreen[]): Option.Option<Review> =>
  Match.value(lastOf(pages).state.phase).pipe(
    Match.tag('Reviewing', ({ reviewing }) => Option.some(reviewing.review)),
    Match.tag('Writing', 'Done', ({ review }) => Option.some(review)),
    Match.orElse(() => Option.none())
  )

/** Set the study's time zone to Vancouver, through the last answer's actions. */
const changeStudyZone = (pages: readonly ImportOnScreen[]): void => {
  const study = Option.getOrThrow(
    Option.flatMap(reviewIn(pages), ({ fileSets }) =>
      Arr.findFirst(
        fileSets,
        (fileSet): fileSet is FileSet.Type & FileSet.Of<'dicom'> =>
          fileSet.origin.format === 'dicom'
      )
    )
  )
  lastOf(pages).actions.changeSettings(
    'dicom',
    [study.origin],
    makeDicomSettings({ timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver') })
  )
}

/** The page under review after reading the recognized HAR and a DICOM study. It gives a function that renders the page again. */
const reviewingPage = async (pages: ImportOnScreen[]): Promise<() => void> => {
  const renderAgain = renderPage(pages)
  act(() => {
    lastOf(pages).actions.pickFiles([
      { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
      dicomPick(STUDY_FILE_NAME, { SeriesInstanceUID: 'S1', SOPInstanceUID: 'I1' }),
    ])
  })
  await waitFor(() => {
    expect(lastOf(pages).state.phase._tag).toBe('Reviewing')
  })
  return renderAgain
}

describe('ReviewedPlan', () => {
  it('should keep the review for a settings change at Reviewing', async () => {
    // Arrange
    const pages: ImportOnScreen[] = []
    const renderAgain = await reviewingPage(pages)
    const before = reviewIn(pages)

    // Act — the read again the settings change starts never lands
    currentRunAuthed = () => new Promise<never>(() => {})
    renderAgain()
    act(() => {
      changeStudyZone(pages)
    })

    // Assert
    await waitFor(() => {
      const { phase } = lastOf(pages).state
      expect(phase._tag === 'Reviewing' && Option.isSome(phase.readAgain)).toBe(true)
    })
    expect(Option.getOrNull(reviewIn(pages))).toBe(Option.getOrNull(before))
  })

  it('should keep the review from Reviewing to Writing to Done', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held })
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    const before = reviewIn(pages)

    // Act
    act(() => {
      lastOf(pages).actions.askToWrite()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })
    const atWriting = reviewIn(pages)
    release()
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Done')
    })

    // Assert
    expect(
      [atWriting, reviewIn(pages)].map(
        (review) => Option.isSome(before) && Option.getOrNull(review) === before.value
      )
    ).toEqual([true, true])
  })

  it('should show the review a choice gives: a new one, with the choice made', async () => {
    // Arrange
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    const before = Option.getOrThrow(reviewIn(pages))
    const keys = before.plan.entries.map(({ record }) => record.key)

    // Act
    act(() => {
      void lastOf(pages).actions.makeChoice(keys, RecordChoice.DontAdd())
    })

    // Assert
    await waitFor(() => {
      expect(Option.getOrNull(reviewIn(pages))).not.toBe(before)
    })
    const underReview = Option.getOrThrow(reviewIn(pages))
    expect({
      labels: underReview.plan.entries.map(PlanEntry.labelOf),
      resolutionLabels: underReview.resolution.map(({ label }) => label),
    }).toEqual({
      labels: keys.map(() => 'DontAdd'),
      resolutionLabels: keys.map(() => 'DontAdd'),
    })
  })

  it('should never show the settings as read again at Writing, the settings changed while writing included, which it says were not applied', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held })
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)

    // Act
    act(() => {
      lastOf(pages).actions.askToWrite()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })
    act(() => {
      changeStudyZone(pages)
    })
    await waitFor(() => {
      expect(screen.queryByText(STUDY_NOT_APPLIED)).not.toBeNull()
    })

    // Assert
    expect({
      phase: lastOf(pages).state.phase._tag,
      readAgainShown: screen
        .getAllByRole('status')
        .some(({ textContent }) => textContent === READING_AGAIN_MESSAGE),
      notAppliedSaid: screen.queryByText(STUDY_NOT_APPLIED) !== null,
    }).toEqual({ phase: 'Writing', readAgainShown: false, notAppliedSaid: true })
    release()
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Done')
    })
  })

  it('should say the settings were not applied, with no failure of a read again, back at Reviewing after settings changed while a write that fails was sent', async () => {
    // Arrange — the server holds the transaction until released, then refuses it
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held, failWrite: () => true })
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    act(() => {
      lastOf(pages).actions.askToWrite()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })
    act(() => {
      changeStudyZone(pages)
    })

    // Act
    release()
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Reviewing')
    })

    // Assert
    expect(screen.queryByText(STUDY_NOT_APPLIED) !== null).toBe(true)
  })

  it('should render no row, nor any other memoised component, again for a settings change at Reviewing', async () => {
    // Arrange — one runner throughout, which holds every effect once told to
    const answering = currentRunAuthed
    let isHolding = false
    currentRunAuthed = (effect, options) =>
      isHolding ? new Promise<never>(() => {}) : answering(effect, options)
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    const before = rendersOfEveryMemoised()

    // Act — the read again the settings change starts never lands
    isHolding = true
    act(() => {
      changeStudyZone(pages)
    })
    await waitFor(() => {
      const { phase } = lastOf(pages).state
      expect(phase._tag === 'Reviewing' && Option.isSome(phase.readAgain)).toBe(true)
    })

    // Assert
    expect({ rowsShown: before > 0, rendersAgain: rendersOfEveryMemoised() - before }).toEqual({
      rowsShown: true,
      rendersAgain: 0,
    })
  })

  it('should render no row, nor any other memoised component, again for a write asked', async () => {
    // Arrange — the server holds the transaction, so the page stays at Writing
    currentRunAuthed = routingServer({ transactionsHeldUntil: new Promise<never>(() => {}) })
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    const before = rendersOfEveryMemoised()

    // Act
    act(() => {
      lastOf(pages).actions.askToWrite()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })

    // Assert
    expect({ rowsShown: before > 0, rendersAgain: rendersOfEveryMemoised() - before }).toEqual({
      rowsShown: true,
      rendersAgain: 0,
    })
  })
})
