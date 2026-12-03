import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type * as ImporterCore from '@wildflowerhealthio/importer-core'
import { RecordChoice } from '@wildflowerhealthio/importer-core'
import { Array as Arr, DateTime, Option } from 'effect'
import { type JSX, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { RECOGNIZED_HAR } from '../screen-fixtures.ts'
import { clearRecorded, routingServer } from '../screen-server.test-helpers.ts'
import { READING_AGAIN_MESSAGE } from './plan-text.ts'
import { ReviewedPlan } from './reviewed-plan.tsx'
import { type ImportPlanPage, useImportPlanPage } from './use-import-plan-page.ts'

/**
 * Covers `ReviewedPlan`, under the page hook, as the screen renders it.
 * It is where the page resolves a plan. A settings change at Reviewing,
 * and the moves from Reviewing to Writing to Done, resolve nothing again.
 * A choice, which gives a new planned batch, resolves it. At Writing, the
 * settings are never shown as read again.
 */

/** How many times the page has called `reviewOf`. */
const resolves = vi.hoisted(() => ({ count: 0 }))

vi.mock('@wildflowerhealthio/importer-core', async (importOriginal) => {
  const actual = await importOriginal<typeof ImporterCore>()
  return {
    ...actual,
    reviewOf: (plannedBatch: ImporterCore.PlannedBatch): ImporterCore.Review => {
      resolves.count += 1
      return actual.reviewOf(plannedBatch)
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
  resolves.count = 0
  currentRunAuthed = routingServer({})
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('TextEncoder', RealmSafeTextEncoder)
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})

/**
 * The page hook with `ReviewedPlan` under it, rendered as the screen
 * renders it, under StrictMode. `pages` gets the hook's answer on every
 * render.
 */
const renderPage = (pages: ImportPlanPage[]): void => {
  const Page = (): JSX.Element => {
    const page = useImportPlanPage()
    pages.push(page)
    const { phase, settings } = page.state
    return (
      <div>
        {phase._tag === 'Reviewing' || phase._tag === 'Writing' || phase._tag === 'Done' ? (
          <ReviewedPlan settings={settings} phase={phase} actions={page} />
        ) : null}
      </div>
    )
  }
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Page />
      </QueryClientProvider>
    </StrictMode>
  )
}

/** The last answer of the page hook. */
const lastOf = (pages: readonly ImportPlanPage[]): ImportPlanPage =>
  Option.getOrThrowWith(Arr.last(pages), () => new Error('The page has not rendered'))

/** The page under review after reading the recognized HAR. */
const reviewingPage = async (pages: ImportPlanPage[]): Promise<void> => {
  renderPage(pages)
  act(() => {
    lastOf(pages).read([
      { fileName: 'portal-session.har', bytes: new TextEncoder().encode(RECOGNIZED_HAR) },
    ])
  })
  await waitFor(() => {
    expect(lastOf(pages).state.phase._tag).toBe('Reviewing')
  })
}

describe('ReviewedPlan', () => {
  it('should not resolve the plan again for a settings change at Reviewing', async () => {
    // Arrange
    const pages: ImportPlanPage[] = []
    await reviewingPage(pages)
    const before = resolves.count

    // Act — the read again the settings change starts never lands
    currentRunAuthed = () => new Promise<never>(() => {})
    act(() => {
      lastOf(pages).applySettings('lifelabs-pdf', {
        ...lastOf(pages).state.settings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      })
    })

    // Assert
    await waitFor(() => {
      const { phase } = lastOf(pages).state
      expect(phase._tag === 'Reviewing' && Option.isSome(phase.readingAgain)).toBe(true)
    })
    expect(resolves.count - before).toBe(0)
  })

  it('should not resolve the plan again from Reviewing to Writing to Done', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held })
    const pages: ImportPlanPage[] = []
    await reviewingPage(pages)
    const before = resolves.count

    // Act
    act(() => {
      lastOf(pages).importPlan()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })
    release()
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Done')
    })

    // Assert
    expect(resolves.count - before).toBe(0)
  })

  it('should resolve the plan a choice makes', async () => {
    // Arrange
    const pages: ImportPlanPage[] = []
    await reviewingPage(pages)
    const before = resolves.count
    const { phase } = lastOf(pages).state
    if (phase._tag !== 'Reviewing') throw new Error('The page reviews a planned batch')
    const keys = phase.review.plannedBatch.plan.entries.map(({ record }) => record.key)

    // Act
    act(() => {
      lastOf(pages).choose(keys, RecordChoice.DontAdd())
    })

    // Assert
    await waitFor(() => {
      expect(resolves.count).toBeGreaterThan(before)
    })
  })
  it('should never show the settings as read again at Writing, the settings changed while writing included', async () => {
    // Arrange — the server holds the transaction until released
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    currentRunAuthed = routingServer({ transactionsHeldUntil: held })
    const pages: ImportPlanPage[] = []
    await reviewingPage(pages)

    // Act
    act(() => {
      lastOf(pages).importPlan()
    })
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Writing')
    })
    act(() => {
      lastOf(pages).applySettings('lifelabs-pdf', {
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
    }).toEqual({ phase: 'Writing', readAgainShown: false })
    release()
    await waitFor(() => {
      expect(lastOf(pages).state.phase._tag).toBe('Done')
    })
  })
})
