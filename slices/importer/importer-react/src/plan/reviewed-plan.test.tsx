import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  PlanEntry,
  type PlannedBatch,
  RecordChoice,
} from '@wildflowerhealthio/importer-core/domain'
import type * as ImporterCoreReview from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, DateTime, Option } from 'effect'
import { type JSX, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { RECOGNIZED_HAR } from '../screen-fixtures.ts'
import { clearRecorded, routingServer } from '../screen-server.test-helpers.ts'
import { useImportMachine } from '../use-import-machine.ts'
import { READING_AGAIN_MESSAGE, settingsNotAppliedMessage } from './plan-text.ts'
import { ReviewedPlan } from './reviewed-plan.tsx'
import type * as RowDetailTextModule from './row-detail-text.tsx'

/**
 * Covers `ReviewedPlan`, under `useImportMachine`, as the screen renders it.
 * It is where the page resolves a plan. A settings change at Reviewing,
 * and the moves from Reviewing to Writing to Done, resolve nothing again.
 * A choice, which gives a new planned batch, resolves it. At Writing, the
 * settings are never shown as read again. Neither a settings change at
 * Reviewing nor an import asked renders a row of the plan again.
 */

/** The planned batches the page has called `reviewOf` with, in order. */
const resolves = vi.hoisted((): { plannedBatches: PlannedBatch[] } => ({ plannedBatches: [] }))

vi.mock('@wildflowerhealthio/importer-core/review', async (importOriginal) => {
  const actual = await importOriginal<typeof ImporterCoreReview>()
  return {
    ...actual,
    reviewOf: (plannedBatch: PlannedBatch): ImporterCoreReview.Review => {
      resolves.plannedBatches.push(plannedBatch)
      return actual.reviewOf(plannedBatch)
    },
  }
})

/** How many times a row's detail has rendered: once per render of a plan record row. */
const detailRenders = vi.hoisted(() => ({ count: 0 }))

vi.mock('./row-detail-text.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof RowDetailTextModule>()
  return {
    ...actual,
    RowDetailText: (props: Parameters<typeof actual.RowDetailText>[0]): JSX.Element => {
      detailRenders.count += 1
      return actual.RowDetailText(props)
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
  resolves.plannedBatches = []
  detailRenders.count = 0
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
 * `useImportMachine` with `ReviewedPlan` under it, rendered as the screen
 * renders it, under StrictMode. `pages` gets the hook's answer on every
 * render. It gives a function that renders it again.
 */
const renderPage = (pages: ImportOnScreen[]): (() => void) => {
  const Page = (): JSX.Element => {
    const page = useImportMachine()
    pages.push(page)
    const { phase, settings } = page.state
    return (
      <div>
        {phase._tag === 'Reviewing' || phase._tag === 'Writing' || phase._tag === 'Done' ? (
          <ReviewedPlan settings={settings} phase={phase} actions={page.actions} />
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

/** The last answer of `useImportMachine`. */
const lastOf = (pages: readonly ImportOnScreen[]): ImportOnScreen =>
  Option.getOrThrowWith(Arr.last(pages), () => new Error('The page has not rendered'))

/** The page under review after reading the recognized HAR. It gives a function that renders the page again. */
const reviewingPage = async (pages: ImportOnScreen[]): Promise<() => void> => {
  const renderAgain = renderPage(pages)
  act(() => {
    lastOf(pages).actions.pickFiles([
      { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
    ])
  })
  await waitFor(() => {
    expect(lastOf(pages).state.phase._tag).toBe('Reviewing')
  })
  return renderAgain
}

describe('ReviewedPlan', () => {
  it('should not resolve the plan again for a settings change at Reviewing', async () => {
    // Arrange
    const pages: ImportOnScreen[] = []
    const renderAgain = await reviewingPage(pages)
    const before = resolves.plannedBatches.length

    // Act — the read again the settings change starts never lands
    currentRunAuthed = () => new Promise<never>(() => {})
    renderAgain()
    act(() => {
      lastOf(pages).actions.changeSettings('lifelabs-pdf', {
        ...lastOf(pages).state.settings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      })
    })

    // Assert
    await waitFor(() => {
      const { phase } = lastOf(pages).state
      expect(phase._tag === 'Reviewing' && Option.isSome(phase.readAgain)).toBe(true)
    })
    expect(resolves.plannedBatches.length - before).toBe(0)
  })

  it('should not resolve the plan again from Reviewing to Writing to Done', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held })
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    const before = resolves.plannedBatches.length

    // Act
    act(() => {
      lastOf(pages).actions.askToImport()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })
    release()
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Done')
    })

    // Assert
    expect(resolves.plannedBatches.length - before).toBe(0)
  })

  it('should resolve the planned batch a choice gives: the one under review, with the choice made', async () => {
    // Arrange
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    const before = resolves.plannedBatches.length
    const { phase } = lastOf(pages).state
    if (phase._tag !== 'Reviewing') throw new Error('The page reviews a planned batch')
    const keys = phase.review.plannedBatch.plan.entries.map(({ record }) => record.key)

    // Act
    act(() => {
      lastOf(pages).actions.makeChoice(keys, RecordChoice.DontAdd())
    })

    // Assert
    await waitFor(() => {
      expect(resolves.plannedBatches.length).toBeGreaterThan(before)
    })
    const { phase: phaseAfterChoice } = lastOf(pages).state
    if (phaseAfterChoice._tag !== 'Reviewing') throw new Error('The page reviews a planned batch')
    const underReview = phaseAfterChoice.review.plannedBatch
    expect({
      isLastResolvedUnderReview: Option.exists(
        Arr.last(resolves.plannedBatches),
        (resolved) => resolved === underReview
      ),
      labels: underReview.plan.entries.map(PlanEntry.labelOf),
    }).toEqual({ isLastResolvedUnderReview: true, labels: keys.map(() => 'DontAdd') })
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
      lastOf(pages).actions.askToImport()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })
    act(() => {
      lastOf(pages).actions.changeSettings('lifelabs-pdf', {
        ...lastOf(pages).state.settings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      })
    })
    await waitFor(() => {
      expect(DateTime.zoneToString(lastOf(pages).state.settings['lifelabs-pdf'].timeZone)).toBe(
        'America/Vancouver'
      )
    })

    // Assert
    expect({
      phase: lastOf(pages).state.phase._tag,
      readAgainShown: screen
        .getAllByRole('status')
        .some(({ textContent }) => textContent === READING_AGAIN_MESSAGE),
      notAppliedSaid:
        screen.queryByText(settingsNotAppliedMessage(['LifeLabs report'], Option.none())) !== null,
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
      lastOf(pages).actions.askToImport()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })
    act(() => {
      lastOf(pages).actions.changeSettings('lifelabs-pdf', {
        ...lastOf(pages).state.settings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      })
    })

    // Act
    release()
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Reviewing')
    })

    // Assert
    expect(
      screen.queryByText(settingsNotAppliedMessage(['LifeLabs report'], Option.none())) !== null
    ).toBe(true)
  })

  it('should render no row again for a settings change at Reviewing', async () => {
    // Arrange — one runner throughout, which holds every effect once told to
    const answering = currentRunAuthed
    let isHolding = false
    currentRunAuthed = (effect, options) =>
      isHolding ? new Promise<never>(() => {}) : answering(effect, options)
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    const before = detailRenders.count

    // Act — the read again the settings change starts never lands
    isHolding = true
    act(() => {
      lastOf(pages).actions.changeSettings('lifelabs-pdf', {
        ...lastOf(pages).state.settings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      })
    })
    await waitFor(() => {
      const { phase } = lastOf(pages).state
      expect(phase._tag === 'Reviewing' && Option.isSome(phase.readAgain)).toBe(true)
    })

    // Assert
    expect({ rowsShown: before > 0, rendersAgain: detailRenders.count - before }).toEqual({
      rowsShown: true,
      rendersAgain: 0,
    })
  })

  it('should render no row again for an import asked', async () => {
    // Arrange — the server holds the transaction, so the page stays at Writing
    currentRunAuthed = routingServer({ transactionsHeldUntil: new Promise<never>(() => {}) })
    const pages: ImportOnScreen[] = []
    await reviewingPage(pages)
    const before = detailRenders.count

    // Act
    act(() => {
      lastOf(pages).actions.askToImport()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })

    // Assert
    expect({ rowsShown: before > 0, rendersAgain: detailRenders.count - before }).toEqual({
      rowsShown: true,
      rendersAgain: 0,
    })
  })
})
