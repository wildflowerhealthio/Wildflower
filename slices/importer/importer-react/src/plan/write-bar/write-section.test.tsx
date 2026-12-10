import { cleanup, screen, within } from '@testing-library/react'
import {
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { ReadAgainFailure, SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { formatRegistry } from '../../registry.ts'
import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import {
  incomingRecordOf,
  needingDecision,
  planOfEntries,
  probableMatch,
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import {
  choicesNotKeptLine,
  fileSetLine,
  IMPORT_THESE_RECORDS_HEADING,
  IMPORT_THESE_RECORDS_LINE,
  IMPORTING_LABEL,
  NO_RECORDS_READ_SENTENCE,
  READING_AGAIN_MESSAGE,
  settingsNotAppliedMessage,
  needsADecisionLabel,
  WRITE_BUTTON_LABEL,
  writeFailureMessage,
} from '../wording/plan-text.ts'
import { WriteSection } from './write-section.tsx'

/**
 * Covers what the Import these records section shows: its heading, the line
 * while there is an Import, the notices above the write bar, and the bar's
 * text beside Import, by priority: the files read again, then how many
 * records need a decision, then what the write holds; busy while the write
 * is in flight; and nothing to import, with no Import.
 */

/** A new Observation, suggested to be saved as new. */
const newObservation = PlanEntry.make(
  MatchedRecord.unmatched(
    incomingRecordOf(
      { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
      'Weight'
    )
  ),
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
)

const ready = reviewedPlanOf(planOfEntries([newObservation]))

const blocked = reviewedPlanOf(
  planOfEntries([
    needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
      probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
    ]),
  ])
)

/** Render the section over `review`, with no failure, nothing not kept, the settings applied and the write not in flight, but for what is given. */
const renderSection = (
  review: Review,
  {
    writeInFlight = false,
    settingsStatus = SettingsStatus.Applied(),
    writeFailure = Option.none(),
    choicesNotKept = 0,
  }: {
    readonly writeInFlight?: boolean
    readonly settingsStatus?: SettingsStatus
    readonly writeFailure?: Option.Option<WriteFailure.Type>
    readonly choicesNotKept?: number
  } = {}
): HTMLElement => {
  renderInPlanContexts(
    <WriteSection
      review={review}
      writeFailure={writeFailure}
      writeInFlight={writeInFlight}
      settingsStatus={settingsStatus}
      choicesNotKept={choicesNotKept}
      editsNotKept={0}
    />
  )
  return screen.getByRole('region', { name: IMPORT_THESE_RECORDS_HEADING })
}

/** The Import button. */
const writeButton = (): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('button', { name: WRITE_BUTTON_LABEL })

/** What Import is described by: the element its `aria-describedby` names. */
const descriptionOf = (button: HTMLButtonElement): HTMLElement | null =>
  document.getElementById(button.getAttribute('aria-describedby') ?? '')

/** What the fake `ResizeObserver` reports of an element: the sizes the write bar reads. */
interface ReportedSize {
  readonly contentRect: { readonly width: number; readonly height: number }
  readonly borderBoxSize: readonly { readonly blockSize: number }[]
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('WriteSection', () => {
  it('heads the section and says the records are written together while there is an Import', () => {
    const section = renderSection(ready)

    expect([
      within(section).getByRole('heading').textContent,
      section.textContent.includes(IMPORT_THESE_RECORDS_LINE),
    ]).toEqual([IMPORT_THESE_RECORDS_HEADING, true])
  })

  it('says how many records need a decision while one has none, beside Import waiting and described by it', () => {
    renderSection(blocked)

    const count = screen.getByRole('button', { name: needsADecisionLabel(1) })
    expect({
      writeDisabled: writeButton().disabled,
      describedByCount: descriptionOf(writeButton()) === count,
    }).toEqual({ writeDisabled: true, describedByCount: true })
  })

  it('says what the write holds and lets it be sent, and says the files are read again while they are, even while a record has no choice', () => {
    const cases = [
      { review: ready, settingsStatus: SettingsStatus.Applied() },
      { review: ready, settingsStatus: SettingsStatus.ReadingAgain() },
      { review: blocked, settingsStatus: SettingsStatus.ReadingAgain() },
    ].map(({ review, settingsStatus }) => {
      renderSection(review, { settingsStatus })
      const shown = {
        status: screen.getByRole('status').textContent,
        describedByStatus: descriptionOf(writeButton()) === screen.getByRole('status'),
        writeDisabled: writeButton().disabled,
        goToRecord: screen.queryByRole('button', { name: needsADecisionLabel(1) }),
      }
      cleanup()
      return shown
    })

    expect(cases).toEqual([
      {
        status: fileSetLine(ready.totals.overall),
        describedByStatus: true,
        writeDisabled: false,
        goToRecord: null,
      },
      {
        status: READING_AGAIN_MESSAGE,
        describedByStatus: true,
        writeDisabled: true,
        goToRecord: null,
      },
      {
        status: READING_AGAIN_MESSAGE,
        describedByStatus: true,
        writeDisabled: true,
        goToRecord: null,
      },
    ])
  })

  it('shows Import busy while the write is in flight, still described by what the write holds', () => {
    renderSection(ready, { writeInFlight: true })

    const status = screen.getByRole('status')
    const busy = screen.getByRole<HTMLButtonElement>('button', { name: IMPORTING_LABEL })
    expect({
      status: status.textContent,
      disabled: busy.disabled,
      busy: busy.getAttribute('aria-busy'),
      describedByStatus: descriptionOf(busy) === status,
    }).toEqual({
      status: fileSetLine(ready.totals.overall),
      disabled: true,
      busy: 'true',
      describedByStatus: true,
    })
  })

  it('says no records were read when there is nothing to import, with no Import and no line', () => {
    const section = renderSection(reviewedPlanOf(planOfEntries([])))

    expect([
      screen.getByRole('status').textContent,
      screen.queryByRole('button'),
      section.textContent.includes(IMPORT_THESE_RECORDS_LINE),
    ]).toEqual([NO_RECORDS_READ_SENTENCE, null, false])
  })

  it('says why the write failed, the settings not applied and the choices not kept above Import, only when there are', () => {
    const failure = WriteFailure.Unanswered()
    const readAgainFailure = Option.some(ReadAgainFailure.ReadingFilesFailed())
    const said = [
      writeFailureMessage(failure),
      settingsNotAppliedMessage([formatRegistry.har.display.title], readAgainFailure),
      choicesNotKeptLine(2),
    ]

    const section = renderSection(ready, {
      writeFailure: Option.some(failure),
      settingsStatus: SettingsStatus.NotApplied({ formats: ['har'], readAgainFailure }),
      choicesNotKept: 2,
    })
    const shown = said.map((text) => {
      const element = within(section).getByText(text, { exact: false })
      return (
        (element.compareDocumentPosition(writeButton()) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      )
    })
    cleanup()
    const none = renderSection(ready)

    expect({
      shownAboveImport: shown,
      none: said.map((text) => none.textContent.includes(text)),
    }).toEqual({ shownAboveImport: [true, true, true], none: [false, false, false] })
  })

  it("keeps the card's height on the document's root while the bar is on the page, and none once it leaves", () => {
    // jsdom has no `ResizeObserver`: this one reports a size to every
    // element observed, as the browser would on its first layout.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly report: (entries: readonly ReportedSize[]) => void
        constructor(report: (entries: readonly ReportedSize[]) => void) {
          this.report = report
        }
        observe(): void {
          this.report([
            { contentRect: { width: 600, height: 90 }, borderBoxSize: [{ blockSize: 90 }] },
          ])
        }
        disconnect(): void {}
      }
    )
    const cardHeight = (): string =>
      document.documentElement.style.getPropertyValue('--write-bar-card-height')

    renderSection(ready)
    const onThePage = cardHeight()
    cleanup()

    expect({ onThePage, gone: cardHeight() }).toEqual({ onThePage: '90px', gone: '' })
  })
})
