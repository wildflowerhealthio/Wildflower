// oxlint-disable import/max-dependencies -- renders the section beside the cards its link goes to, from plans built here
import { act, cleanup, type RenderResult, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  ImportPlan,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { PlanningFailure } from '@wildflowerhealthio/importer-core/planning'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { type PickedFile, FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { fileSetTitleOf } from '../file-set-title.ts'
import { samePersonQuestionCardDomId } from '../manual-inspection-record-card-ids.ts'
import { ManualInspectionRecords } from '../manual-inspection-records/manual-inspection-records.tsx'
import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import {
  emptyPickedFile,
  incomingRecordOf,
  combinedPairOf,
  needingDecision,
  planOfEntries,
  probableMatch,
  reviewedPlanOf,
  STORED_TYRA,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import {
  choicesNotCarriedOverLine,
  editsNotCarriedOverLine,
  recordCountLine,
  recordGroupLine,
  IMPORT_THESE_RECORDS_HEADING,
  IMPORT_THESE_RECORDS_LINE,
  IMPORTING_LABEL,
  NO_RECORDS_READ_SENTENCE,
  NONE_NEW_OR_UPDATED_SENTENCE,
  READING_AGAIN_MESSAGE,
  READ_SERVER_AGAIN_LABEL,
  settingsNotAppliedMessage,
  decisionsToMakeLabel,
  WOULD_REPLACE_STORED_RECORDS_MESSAGE,
  WRITE_BUTTON_LABEL,
  writeFailureMessage,
} from '../wording/plan-text.ts'
import { WriteSection } from './write-section.tsx'

/**
 * Covers what the Import these records section shows: its heading, the line
 * while there is an Import, the notices above the write bar, and the bar's
 * text beside Import, by priority: the files read again, then how many
 * records need a decision, then what the write holds; busy while the write
 * is in flight; nothing to import, with no Import; and the same content
 * docked once the card is scrolled past, and gone once it is back.
 */

/** A new Observation, suggested to be saved as new. */
const newObservation = PlanEntry.make(
  incomingRecordOf(
    { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
    'Weight'
  ),
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
)

const ready = reviewedPlanOf(planOfEntries([newObservation]))

/**
 * A new Observation under a derived id, suggested to be saved as new: a
 * record whose literal a write reads before it sends.
 */
const newObservationUnderDerivedId = (designation: string): PlanEntry.Type =>
  PlanEntry.make(
    incomingRecordOf(
      { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
      designation,
      'a.har',
      { _tag: 'Derived', id: `derived-${designation}` }
    ),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/** The picked files of a capture whose settings were not applied: the one the plans' records come from. */
const CAPTURE_PICKED_FILES: Arr.NonEmptyReadonlyArray<PickedFile.WithContentHash> = [
  emptyPickedFile(0, 'a.har'),
]

const blocked = reviewedPlanOf(
  planOfEntries([
    needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
      probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
    ]),
  ])
)

/** What the section is given besides the review: no failure, nothing not carried over and the settings applied, but for what is given. */
interface SectionGiven {
  readonly settingsStatus?: SettingsStatus
  readonly writeFailure?: Option.Option<WriteFailure.Type>
  readonly choicesNotCarriedOver?: number
  readonly editsNotCarriedOver?: number
}

/** The section over `review` and what is `given`. */
const sectionOf = (
  review: Review,
  {
    settingsStatus = SettingsStatus.Applied(),
    writeFailure = Option.none(),
    choicesNotCarriedOver = 0,
    editsNotCarriedOver = 0,
  }: SectionGiven = {}
): JSX.Element => (
  <WriteSection
    review={review}
    writeFailure={writeFailure}
    settingsStatus={settingsStatus}
    choicesNotCarriedOver={choicesNotCarriedOver}
    editsNotCarriedOver={editsNotCarriedOver}
  />
)

/** Render the section over `review` and what is `given`, the write not in flight unless `writeInFlight`; its `rerender` renders it again. */
const renderSectionOf = (
  review: Review,
  { writeInFlight = false, ...given }: SectionGiven & { readonly writeInFlight?: boolean } = {}
): RenderResult => renderInPlanContexts(sectionOf(review, given), { writeInFlight })

/** Render the section over `review` and what is `given`, and return it. */
const renderSection = (
  review: Review,
  given: SectionGiven & { readonly writeInFlight?: boolean } = {}
): HTMLElement => {
  renderSectionOf(review, given)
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
  readonly borderBoxSize: readonly { readonly inlineSize: number; readonly blockSize: number }[]
}

/** The write bar's two lines over the ready plan's counts, as its text reads. */
const writeTally = `${recordCountLine(ready.totals.overall)} ${recordGroupLine(ready.totals.overall)}`

/** Report the card's box to the write bar's `IntersectionObserver`, its top at `top`. */
let reportCardTop: (top: number) => void = () => {}

/** Settle the docked bar's fade out, once it has started one. */
let endFade: () => void = () => {}

/**
 * Stand in for what jsdom lacks: an `IntersectionObserver` the test reports
 * the card's place through, a `ResizeObserver` that reports a 600 by 90 box
 * for every element, as the browser would on its first layout, and an
 * element's running animations, one fade the test ends.
 */
const stubLayout = (): void => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        report: (entries: readonly { readonly boundingClientRect: DOMRectReadOnly }[]) => void
      ) {
        reportCardTop = (top) => {
          act(() => {
            report([{ boundingClientRect: new DOMRect(0, top, 600, 90) }])
          })
        }
      }
      observe(): void {}
      disconnect(): void {}
    }
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly report: (entries: readonly ReportedSize[]) => void
      constructor(report: (entries: readonly ReportedSize[]) => void) {
        this.report = report
      }
      observe(): void {
        this.report([{ borderBoxSize: [{ inlineSize: 600, blockSize: 90 }] }])
      }
      disconnect(): void {}
    }
  )
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: (): readonly { readonly finished: Promise<void> }[] => {
      const { promise, resolve } = Promise.withResolvers<void>()
      endFade = () => {
        resolve()
      }
      return [{ finished: promise }]
    },
  })
}

/** Every Import on the page: the card's, then the docked bar's while it is there. */
const writeButtons = (): HTMLButtonElement[] =>
  screen.queryAllByRole<HTMLButtonElement>('button', { name: WRITE_BUTTON_LABEL })

/** The docked bar's height as the document's root holds it. */
const dockedHeight = (): string =>
  document.documentElement.style.getPropertyValue('--write-bar-docked-height')

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(Element.prototype, 'getAnimations')
})

describe('WriteSection', () => {
  it('heads the section and says the records are written together while there is an Import', () => {
    const section = renderSection(ready)

    expect([
      within(section).getByRole('heading').textContent,
      section.textContent.includes(IMPORT_THESE_RECORDS_LINE),
    ]).toEqual([IMPORT_THESE_RECORDS_HEADING, true])
  })

  it('says how many records need a decision while one has none, with a way to the first, beside Import waiting and described by it', () => {
    renderSection(blocked)

    const status = screen.getByRole('status')
    expect({
      status: status.textContent,
      goToRecord: screen.queryAllByRole('button', { name: decisionsToMakeLabel(1) }).length,
      writeDisabled: writeButton().disabled,
      describedByStatus: descriptionOf(writeButton()) === status,
    }).toEqual({
      status: decisionsToMakeLabel(1),
      goToRecord: 1,
      writeDisabled: true,
      describedByStatus: true,
    })
  })

  it('counts one decision for the records a same-person question asks about, and goes to its card, before a record’s that comes first in the plan', async () => {
    // Arrange — a record that needs a decision, then two Tyras asked about together
    const { asked } = combinedPairOf()
    const nadia = needingDecision(
      incomingRecordOf(tyraWire({ name: [{ family: 'Okoro', given: ['Nadia'] }] }), 'Nadia Okoro'),
      [probableMatch(STORED_TYRA)]
    )
    const review = reviewedPlanOf(
      ImportPlan.make({
        ...planOfEntries([nadia, ...asked.entries]),
        samePersonQuestions: asked.samePersonQuestions,
      })
    )
    // jsdom has no `scrollIntoView`
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    renderInPlanContexts(<ManualInspectionRecords review={review} />)
    renderSection(review)

    // Act
    await userEvent.click(screen.getByRole('button', { name: decisionsToMakeLabel(2) }))

    // Assert
    expect({
      scrolledTo: scrollIntoView.mock.contexts.map((card) =>
        card instanceof HTMLElement ? card.id : null
      ),
      focused: document.activeElement?.getAttribute('aria-label'),
    }).toEqual({
      scrolledTo: [samePersonQuestionCardDomId(0)],
      focused: 'Tyra Banks from a.har',
    })
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })

  it("announces each state from one status line, the card's, there in every state", () => {
    const { rerender } = renderSectionOf(blocked)
    const first = screen.queryAllByRole('status')
    const states = [ready, blocked].map((review) => {
      rerender(sectionOf(review))
      const statuses = screen.queryAllByRole('status')
      return {
        sameLine: statuses.length === 1 && statuses[0] === first[0],
        text: statuses[0]?.textContent,
      }
    })

    expect({ first: first.map((status) => status.textContent), states }).toEqual({
      first: [decisionsToMakeLabel(1)],
      states: [
        { sameLine: true, text: writeTally },
        { sameLine: true, text: decisionsToMakeLabel(1) },
      ],
    })
  })

  it('announces the choices and edits not carried over from a live region there before them', () => {
    const { rerender } = renderSectionOf(ready)
    const section = screen.getByRole('region', { name: IMPORT_THESE_RECORDS_HEADING })
    const liveBefore = Array.from(section.querySelectorAll('[role="status"], [aria-live="polite"]'))

    rerender(sectionOf(ready, { choicesNotCarriedOver: 2, editsNotCarriedOver: 1 }))

    expect(
      [choicesNotCarriedOverLine(2), editsNotCarriedOverLine(1)].map((text) =>
        liveBefore.includes(
          within(section).getByText(text).closest('[role="status"], [aria-live="polite"]') ??
            section
        )
      )
    ).toEqual([true, true])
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
        goToRecord: screen.queryByRole('button', { name: decisionsToMakeLabel(1) }),
      }
      cleanup()
      return shown
    })

    expect(cases).toEqual([
      {
        status: writeTally,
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
      status: writeTally,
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

  it('says no record is new or updated when every record read is not added, not that each is the same as an existing one', () => {
    const notAdded = PlanEntry.make(
      incomingRecordOf(tyraWire(), 'Tyra'),
      Suggestion.make(Option.some(RecordChoice.DontAdd()), Suggestion.NoMatch())
    )

    renderSection(reviewedPlanOf(planOfEntries([notAdded])))

    expect([screen.getByRole('status').textContent, screen.queryByRole('button')]).toEqual([
      NONE_NEW_OR_UPDATED_SENTENCE,
      null,
    ])
  })

  it('names the record a write would have replaced a stored record with, and reads the server again when asked', () => {
    const oneWeight = reviewedPlanOf(planOfEntries([newObservationUnderDerivedId('weight')]))
    const derivedLiteralsCreated =
      oneWeight.write._tag === 'Ready' ? oneWeight.write.derivedLiteralsCreated : []
    if (!Arr.isNonEmptyReadonlyArray(derivedLiteralsCreated)) {
      throw new Error('The plan saves its record as new under a derived id')
    }
    const askToReadAgain = vi.fn<() => void>()

    renderInPlanContexts(
      sectionOf(oneWeight, {
        writeFailure: Option.some(
          WriteFailure.WouldReplaceStoredRecords({ literalReferences: derivedLiteralsCreated })
        ),
      }),
      { actions: { askToReadAgain } }
    )
    const notice = screen.getByRole('alert')
    within(notice).getByRole('button', { name: READ_SERVER_AGAIN_LABEL }).click()

    expect({
      says: notice.textContent.includes(WOULD_REPLACE_STORED_RECORDS_MESSAGE),
      names: within(notice)
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent),
      askedToReadAgain: askToReadAgain.mock.calls.length,
    }).toEqual({ says: true, names: ['Weight'], askedToReadAgain: 1 })
  })

  it('names each of two records with one title that a write would have replaced a stored record with, with no React warning', () => {
    const twoWeights = reviewedPlanOf(
      planOfEntries(['first weight', 'second weight'].map(newObservationUnderDerivedId))
    )
    const derivedLiteralsCreated =
      twoWeights.write._tag === 'Ready' ? twoWeights.write.derivedLiteralsCreated : []
    if (!Arr.isNonEmptyReadonlyArray(derivedLiteralsCreated)) {
      throw new Error('The plan saves its records as new under derived ids')
    }
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    renderSection(twoWeights, {
      writeFailure: Option.some(
        WriteFailure.WouldReplaceStoredRecords({ literalReferences: derivedLiteralsCreated })
      ),
    })

    expect({
      names: within(screen.getByRole('alert'))
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent),
      warnings: consoleError.mock.calls,
    }).toEqual({ names: ['Weight', 'Weight'], warnings: [] })
  })

  it('says why the write failed, the settings not applied and the choices not carried over above Import, only when there are', () => {
    const failure = WriteFailure.Unanswered()
    const readAgainFailure = Option.some(PlanningFailure.FilesNotRead())
    const said = [
      writeFailureMessage(failure),
      settingsNotAppliedMessage(
        [fileSetTitleOf({ format: 'har', pickedFiles: CAPTURE_PICKED_FILES })],
        readAgainFailure
      ),
      choicesNotCarriedOverLine(2),
    ]

    const section = renderSection(ready, {
      writeFailure: Option.some(failure),
      settingsStatus: SettingsStatus.NotApplied({
        fileSetIds: [FileSetId.make('har', CAPTURE_PICKED_FILES)],
        readAgainFailure,
      }),
      choicesNotCarriedOver: 2,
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

  it('docks no bar while the card is in the window or below it', () => {
    stubLayout()
    renderSection(ready)

    const docked = [1600, 400, 40, 0].map((top) => {
      reportCardTop(top)
      return { imports: writeButtons().length, dockedHeight: dockedHeight() }
    })

    expect(docked).toEqual(docked.map(() => ({ imports: 1, dockedHeight: '' })))
  })

  it("docks the same content once the card's top edge is scrolled past, each Import described by its own text, announced from the card only", () => {
    stubLayout()
    renderSection(ready)

    reportCardTop(-1)

    const descriptions = writeButtons().map(descriptionOf)
    expect({
      descriptions: descriptions.map((description) => description?.textContent),
      distinctDescriptions: new Set(descriptions).size,
      statuses: screen.getAllByRole('status').map((status) => descriptions.indexOf(status)),
      dockedHeight: dockedHeight(),
    }).toEqual({
      descriptions: Array(2).fill(writeTally),
      distinctDescriptions: 2,
      statuses: [0],
      dockedHeight: '90px',
    })
  })

  it('docks how many records need a decision, going to the first, while one has none', () => {
    stubLayout()
    renderSection(blocked)

    reportCardTop(-1)

    const descriptions = writeButtons().map(descriptionOf)
    expect({
      descriptions: descriptions.map((description) => description?.textContent),
      distinctDescriptions: new Set(descriptions).size,
      goToRecord: screen.getAllByRole('button', { name: decisionsToMakeLabel(1) }).length,
    }).toEqual({
      descriptions: Array(2).fill(decisionsToMakeLabel(1)),
      distinctDescriptions: 2,
      goToRecord: 2,
    })
  })

  it('keeps the docked bar inert while it fades out once the card is back, and gone with its height once the fade ends', async () => {
    stubLayout()
    renderSection(ready)
    reportCardTop(-1)

    reportCardTop(40)
    const fading = {
      imports: writeButtons().length,
      inert: writeButtons()[1]?.closest('[inert]') !== null,
    }
    await act(async () => {
      endFade()
      await Promise.resolve()
    })

    expect({ fading, imports: writeButtons().length, dockedHeight: dockedHeight() }).toEqual({
      fading: { imports: 2, inert: true },
      imports: 1,
      dockedHeight: '',
    })
  })

  it("hands focus to the card's Import when the docked bar leaves holding it", () => {
    stubLayout()
    renderSection(ready)
    reportCardTop(-1)
    writeButtons()[1]?.focus()

    reportCardTop(40)

    expect(document.activeElement).toBe(writeButtons()[0])
  })
})
