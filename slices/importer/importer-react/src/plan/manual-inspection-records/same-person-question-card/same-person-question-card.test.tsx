// oxlint-disable import/max-dependencies -- the card over the Review machine and the page's own confirm, on plans built with importer-core's builders
import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { HealthCardIdentifier } from '@wildflowerhealthio/fhir-ca-infoway'
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { ImportPlan, RecordChoice, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import {
  applySamePersonAnswer,
  combineIncomingRecords,
  editOfTerminalFrom,
  OnePerson,
  recordsToCombineOf,
  ReviewMachine,
  synthesizedCombinationOf,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Either, Option, Schema } from 'effect'
import { type JSX, useMemo, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../../native-dialog.test-helpers.ts'
import { choiceActionsOf, type ImportActions } from '../../../use-import-machine.ts'
import { ImportActionsProvider } from '../../import-actions-provider.tsx'
import { OpenRecordActionContext } from '../../open-record-action-context.ts'
import { importActionsOf } from '../../plan-contexts.test-helpers.tsx'
import {
  batchOf,
  exactMatches,
  fuzzyMatches,
  incomingRecordOf,
  probableMatch,
  READ_AT,
  storedOf,
  suggestedPlanOf,
} from '../../plan.test-helpers.ts'
import {
  CANCEL_LABEL,
  CHECK_COMBINED_RECORD_LABEL,
  COMBINE_RECORDS_LABEL,
  combineRecordsLabel,
  COMBINED_RECORD_HEADING,
  COMBINED_RECORD_JSON_LABEL,
  decisionsToMakeLabel,
  SAVE_AS_NEW_LABEL,
  SHOW_JSON_LABEL,
  TICK_TWO_OR_MORE_LABEL,
} from '../../wording/plan-text.ts'
import {
  CHANGE_ANSWER_LABEL,
  DECIDED_ON_ITS_OWN_CARD_LINE,
  DECIDED_WITH_RECORD_COMBINED_INTO_LINE,
  KEEP_SEPARATE_LABEL,
} from '../../wording/same-person-question-text.ts'
import { GoToRecordButton } from '../../write-bar/go-to-record-button.tsx'
import { WriteInFlightContext } from '../../write-in-flight-context.ts'
import { ManualInspectionRecords } from '../manual-inspection-records.tsx'

/**
 * Covers the card of a same-person question over the real Review machine and
 * the page's confirm: what it lists, says and ticks, each way to answer it,
 * and taking the answer back.
 */

/** A person as a file writes them, invented. */
interface WrittenPerson {
  readonly resourceType?: 'Patient' | 'Practitioner'
  readonly family?: string
  readonly given?: readonly string[]
  readonly birthDate?: string
  readonly healthCard?: string
  readonly chart?: string
  readonly fields?: object
}

type Found = readonly [ReturnType<typeof incomingRecordOf>, ResourceMatch.SearchResult]

const CHART = 'https://charts.example/number'

/** `person` as the file `fileName` brings them, under a number of that file's own, with `stored` found by identifier. */
const personIn = (
  fileName: string,
  { resourceType = 'Patient', family = 'Banks', given = ['Tyra'], ...person }: WrittenPerson,
  stored: Option.Option<FhirResourceWithId> = Option.none()
): Found => [
  incomingRecordOf(
    {
      resourceType,
      name: [{ family, given }],
      birthDate: person.birthDate,
      identifier: [
        { system: 'https://files.example/account', value: fileName },
        ...(person.healthCard === undefined
          ? []
          : [
              {
                system: HealthCardIdentifier.HealthCardNumberSystem.ON,
                value: person.healthCard,
              },
            ]),
        ...(person.chart === undefined ? [] : [{ system: CHART, value: person.chart }]),
      ],
      ...person.fields,
    },
    fileName,
    fileName
  ),
  Option.match(stored, { onNone: () => ResourceMatch.NothingFound(), onSome: exactMatches }),
]

/** Three of one Tyra Banks, and the last her namesake. */
const fourFiles = [
  personIn('pharmacy.har', { fields: { telecom: [{ system: 'phone', value: '555-0100' }] } }),
  personIn('lab.pdf', {
    family: 'BANKS',
    given: ['TYRA'],
    birthDate: '1990-04-02',
    healthCard: '1234567890',
  }),
  personIn('clinic.har', {
    birthDate: '1990-04-02',
    healthCard: '1234567890',
    fields: { gender: 'female' },
  }),
  personIn('other-lab.pdf', { birthDate: '1962-11-30', healthCard: '8870123456' }),
]

/** Each event the page delivers to the Review machine, re-armed each test. */
let eventsDelivered = vi.fn<(event: ReviewMachine.Event) => void>()

/** Needs a decision over a Review machine that takes each event the page sends, beside the write bar's way to the first decision to make. */
const Reviewed = ({
  plan,
  writeInFlight,
}: {
  readonly plan: ImportPlan.Type
  readonly writeInFlight: boolean
}): JSX.Element => {
  const [state, setState] = useState(() =>
    ReviewMachine.startReviewing({ ...batchOf(plan), readAt: READ_AT, plan })
  )
  const actions = useMemo((): ImportActions => {
    // After the action returns, as `useImportMachine` applies its events: a dialog has closed by then.
    const step = (event: ReviewMachine.Event): void => {
      eventsDelivered(event)
      void Promise.resolve().then(() => {
        setState((before) => {
          const outcome = ReviewMachine.apply({ state: before, event })
          return outcome._tag === 'Continues' ? outcome.destination : before
        })
      })
    }
    const changeChoices: ImportActions['changeChoices'] = (change) => {
      step(change)
      return Promise.resolve('Changed')
    }
    return importActionsOf({
      ...choiceActionsOf(changeChoices),
      changeChoices,
      setRecordEdit: (key, edit) => {
        step(ReviewMachine.Event.RecordEditSet({ key, edit }))
      },
    })
  }, [])
  const keysToDecide = ImportPlan.keysToDecide(state.review.plan)
  return (
    <WriteInFlightContext value={writeInFlight}>
      <OpenRecordActionContext value={() => undefined}>
        <ImportActionsProvider actions={actions} reviewMachineState={state}>
          <ManualInspectionRecords review={state.review} />
          {Arr.isNonEmptyReadonlyArray(keysToDecide) ? (
            <GoToRecordButton plan={state.review.plan} keysToDecide={keysToDecide} />
          ) : null}
        </ImportActionsProvider>
      </OpenRecordActionContext>
    </WriteInFlightContext>
  )
}

const renderPlan = (plan: ImportPlan.Type, writeInFlight = false): void => {
  render(<Reviewed plan={plan} writeInFlight={writeInFlight} />)
}

const renderQuestion = (found: readonly Found[], writeInFlight = false): void => {
  renderPlan(suggestedPlanOf(found), writeInFlight)
}

/** The key of the record `found` brings. */
const keyOfFound = ([record]: Found): ReturnType<typeof RecordKeyed.keyOf> =>
  RecordKeyed.keyOf(record)

/** `plan` with the records `found` brings said to be one person, their combined record accepted as shown. */
const saidToBeOne = (plan: ImportPlan.Type, found: readonly Found[]): ImportPlan.Type => {
  const recordsToCombine = Option.getOrThrow(recordsToCombineOf(plan, found.map(keyOfFound)))
  const combination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
  return Either.getOrThrow(
    applySamePersonAnswer(plan, {
      onePerson: Option.some(
        OnePerson.CombinedAsNew({
          ...recordsToCombine,
          editOfTerminal: editOfTerminalFrom(combination, combination.synthesized),
        })
      ),
      savedAsNew: [],
    })
  )
}

/** The card, whose title is the question until it is answered. */
const card = (): HTMLElement =>
  screen.getByRole('region', {
    name: /^(?:Are these the same|Same person|Separate people|Several people|Each decided)/u,
  })

/** Each paragraph of `element` and of what it holds, in order. */
const linesOf = (element: HTMLElement): readonly (string | null)[] =>
  [...element.querySelectorAll('p')].map(({ textContent }) => textContent)

/** What `element`, the lines said of a record, says, a no-break space as a space. */
const recordText = (element: Element | null | undefined): string =>
  [...(element?.children ?? [])]
    .map(({ textContent }) => textContent)
    .join(' | ')
    .replaceAll('\u00A0', ' ')

/** Each record to tick: what its line says, `x` before one that is ticked. */
const recordsToTick = (): readonly string[] =>
  within(card())
    .queryAllByRole<HTMLInputElement>('checkbox')
    .map((checkbox) => `${checkbox.checked ? 'x ' : ''}${recordText(checkbox.nextElementSibling)}`)

/** Each record answered, what its line says. */
const recordsAnswered = (): readonly string[] =>
  within(card())
    .queryAllByRole('listitem')
    .map((item) => recordText(item.querySelector('button > span')))

const button = (name: string): HTMLButtonElement =>
  within(card()).getByRole<HTMLButtonElement>('button', { name })

/** The label of each button of the card that answers, and whether it is disabled. */
const answers = (): readonly string[] =>
  within(card())
    .getAllByRole<HTMLButtonElement>('button')
    .map(({ textContent, disabled }) => `${textContent}${disabled ? ' (disabled)' : ''}`)

const tick = (fileName: string): Promise<void> =>
  userEvent.click(
    within(card()).getByRole('checkbox', { name: new RegExp(`from ${fileName}$`, 'u') })
  )

const combineTicked = async (): Promise<void> => {
  await userEvent.click(button(CHECK_COMBINED_RECORD_LABEL))
  await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))
}

/** The tag of each event delivered since `from` of them were. */
const eventsSince = (from: number): readonly string[] =>
  eventsDelivered.mock.calls.slice(from).map(([event]) => event._tag)

/** The heading of each card of Needs a decision. */
const cardTitles = (): readonly (string | null)[] =>
  screen.getAllByRole('heading', { level: 3 }).map(({ textContent }) => textContent)

/** Combine the records of `fileNames` by hand, through the combine dialog's own list, with the combined record as shown. */
const combineByHand = async (fileNames: readonly string[]): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: combineRecordsLabel('Patient') }))
  const dialog = screen.getByRole('dialog')
  for (const fileName of fileNames) {
    // oxlint-disable-next-line no-await-in-loop -- one tick after another, as a reviewer ticks
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: new RegExp(`from ${fileName}$`, 'u') })
    )
  }
  await userEvent.click(within(dialog).getByRole('button', { name: CHECK_COMBINED_RECORD_LABEL }))
  await userEvent.click(within(dialog).getByRole('button', { name: COMBINE_RECORDS_LABEL }))
}

/** The write bar's way to the first decision to make, while one is to be made. */
const decisionsToMake = (): HTMLElement | null =>
  screen.queryByRole('button', { name: /^\d+ decisions? to make$/u })

const RECORDS_AT_FIRST = [
  'Tyra Banks | No birth date | Imported · pharmacy.har | Same name as lab.pdf, with no birth date to compare',
  'x TYRA BANKS | 1990-04-02 | Imported · lab.pdf | Same health card number, name and birth date as clinic.har',
  'x Tyra Banks | 1990-04-02 · female | Imported · clinic.har | Same health card number, name and birth date as lab.pdf',
  'Tyra Banks | 1962-11-30 | Imported · other-lab.pdf | Same name as pharmacy.har, with no birth date to compare | Different birth date from lab.pdf and clinic.har',
]

stubNativeDialogPerTest()

/** The stubbed `scrollIntoView` (jsdom has none), re-armed each test. */
let scrollIntoView = vi.fn()

beforeEach(() => {
  eventsDelivered = vi.fn()
  scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView
})

afterEach(() => {
  cleanup()
  // jsdom has no `scrollIntoView` of its own to put back.
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

describe('SamePersonQuestionCard', () => {
  it('asks once about the four files’ records, each with why it is listed, the likely ones ticked, and no card for each', () => {
    // Act
    renderQuestion(fourFiles)

    // Assert
    expect({
      cards: screen.getAllByRole('heading', { level: 3 }).map(({ textContent }) => textContent),
      records: recordsToTick(),
      lines: linesOf(card()),
      answers: answers(),
    }).toEqual({
      cards: ['Are these the same person?'],
      records: RECORDS_AT_FIRST,
      lines: [
        '4 Patient records may be Tyra Banks. The likely ones start ticked.',
        'Records left unticked are saved as new, apart from 2 that may be the same person, which you are asked about next.',
      ],
      answers: [KEEP_SEPARATE_LABEL, CHECK_COMBINED_RECORD_LABEL],
    })
  })

  it('offers to combine records by hand after the question, never before it', () => {
    renderQuestion(fourFiles)

    const link = screen.getByRole('button', { name: combineRecordsLabel('Patient') })
    expect(card().compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(
      0
    )
  })

  it('announces with a checkbox its birth date and why it is listed, and names their group by the question', () => {
    renderQuestion(fourFiles)

    const namesake = within(card()).getByRole('checkbox', {
      name: 'Tyra Banks from other-lab.pdf',
    })
    expect({
      group: within(card()).queryByRole('group', { name: 'Are these the same person?' }) !== null,
      described: (namesake.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((domId) => document.getElementById(domId)?.textContent),
    }).toEqual({
      group: true,
      described: [
        '1962-11-30',
        'Same name as pharmacy.har, with no birth date to compare',
        'Different birth date from lab.pdf and clinic.har',
      ],
    })
  })

  it('warns when ticked records say they are different people, and waits for two to be ticked', async () => {
    renderQuestion(fourFiles)

    await tick('other-lab.pdf')
    const warning = within(card()).getByRole('status').textContent
    await tick('other-lab.pdf')
    await tick('lab.pdf')

    expect({
      warning,
      stillWarned: within(card()).queryByRole('status') !== null,
      answers: answers(),
    }).toEqual({
      warning:
        '!Warning: TYRA BANKS from lab.pdf and Tyra Banks from other-lab.pdf have different birth dates. Tyra Banks from clinic.har and Tyra Banks from other-lab.pdf have different birth dates. Combine them only if they are all the same person.',
      stillWarned: false,
      answers: [KEEP_SEPARATE_LABEL, `${TICK_TWO_OR_MORE_LABEL} (disabled)`],
    })
  })

  it('opens the combine dialog at the combined record, with no way to its list, and comes back with the ticks and focus on Cancel', async () => {
    // Arrange
    renderQuestion(fourFiles)
    await tick('pharmacy.har')

    // Act
    await userEvent.click(button(CHECK_COMBINED_RECORD_LABEL))
    const dialog = screen.getByRole('dialog')
    const savedAsNew = within(dialog).getByText(/^This is saved as a new record/u)
    const step = within(dialog)
      .getAllByRole('heading', { level: 3 })
      .map(({ textContent }) => textContent)
    await userEvent.click(within(dialog).getByText(SHOW_JSON_LABEL))
    const opened = {
      step,
      saysSavedAsNewAboveActions:
        (savedAsNew.compareDocumentPosition(
          within(dialog).getByRole('button', { name: COMBINE_RECORDS_LABEL })
        ) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
      birthDate: Schema.decodeUnknownSync(Schema.Struct({ birthDate: Schema.String }))(
        JSON.parse(
          within(dialog).getByLabelText<HTMLTextAreaElement>(COMBINED_RECORD_JSON_LABEL).value
        )
      ).birthDate,
      back: within(dialog).queryByRole('button', { name: 'Back' }) !== null,
    }
    await userEvent.click(within(dialog).getByRole('button', { name: CANCEL_LABEL }))

    // Assert
    expect({
      opened,
      dialogShown: screen.queryByRole('dialog') !== null,
      focused: document.activeElement?.textContent,
      ticked: recordsToTick().filter((line) => line.startsWith('x')).length,
    }).toEqual({
      opened: {
        step: [COMBINED_RECORD_HEADING],
        saysSavedAsNewAboveActions: true,
        birthDate: '1990-04-02',
        back: false,
      },
      dialogShown: false,
      focused: CHECK_COMBINED_RECORD_LABEL,
      ticked: 3,
    })
  })

  it('combines the ticked records and saves the one left as new, says so with focus on the title, and asks nothing more', async () => {
    renderQuestion(fourFiles)
    await tick('pharmacy.har')

    await combineTicked()

    expect({
      lines: linesOf(card()),
      answered: recordsAnswered(),
      toTick: recordsToTick(),
      focused: document.activeElement?.textContent,
    }).toEqual({
      lines: ['3 records are combined into one, which is saved as new. 1 record is saved as new.'],
      answered: [
        'Tyra BanksCombined | 1990-04-02 · female | Imported · pharmacy.har, lab.pdf, and clinic.har | Saved as new · 2 records combined into it',
        'TYRA BANKS | 1990-04-02 | Imported · lab.pdf | Combined into Tyra Banks from pharmacy.har, which is saved as new',
        'Tyra Banks | 1990-04-02 · female | Imported · clinic.har | Combined into Tyra Banks from pharmacy.har, which is saved as new',
        'Tyra Banks | 1962-11-30 | Imported · other-lab.pdf | Saved as new',
      ],
      toTick: [],
      focused: 'Same person: Tyra Banks, apart from 1 record',
    })
  })

  it('asks about the two left unticked that may still be one, alone, under the answer already given', async () => {
    renderQuestion(fourFiles)

    await combineTicked()

    expect({
      lines: linesOf(card()),
      answered: recordsAnswered().length,
      group: within(card()).queryByRole('group', { name: 'Still to answer' }) !== null,
      toTick: recordsToTick(),
    }).toEqual({
      lines: [
        '2 records are combined into one, which is saved as new.',
        '2 more Patient records may be one person. None starts ticked: nothing shows which are the same person.',
        'Records left unticked are saved as new.',
      ],
      answered: 2,
      group: true,
      toTick: [
        'Tyra Banks | No birth date | Imported · pharmacy.har | Same name, with no birth date to compare',
        'Tyra Banks | 1962-11-30 | Imported · other-lab.pdf | Same name, with no birth date to compare',
      ],
    })
  })

  it('keeps every record separate at once, says so, and no longer says that an answer is waited on', async () => {
    renderQuestion(fourFiles)
    const waitsLine =
      'Some of the records in your files may be the same person. Nothing is imported until you have answered.'
    const saidWaitsAtFirst = screen.queryByText(waitsLine) !== null

    await userEvent.click(button(KEEP_SEPARATE_LABEL))

    expect({
      saidWaitsAtFirst,
      saysWaits: screen.queryByText(waitsLine) !== null,
      lines: linesOf(card()),
      where: recordsAnswered().map((line) => line.split(' | ').at(-1)),
      focused: document.activeElement?.textContent,
    }).toEqual({
      saidWaitsAtFirst: true,
      saysWaits: false,
      lines: ['Kept separate: each is saved as a new record.'],
      where: ['Saved as new', 'Saved as new', 'Saved as new', 'Saved as new'],
      focused: 'Separate people',
    })
  })

  it('asks again on Change in one step, each record as its file states it, only once the reviewer agrees to lose the combined record’s JSON, which the confirm names', async () => {
    // Arrange
    renderQuestion(fourFiles)
    await tick('pharmacy.har')
    await combineTicked()
    const answered = { lines: linesOf(card()), records: recordsAnswered() }

    // Act
    await userEvent.click(button(CHANGE_ANSWER_LABEL))
    const confirm = screen.getByRole('dialog', { name: 'Change your answer?' })
    const confirmLine = linesOf(confirm)
    await userEvent.click(within(confirm).getByRole('button', { name: CANCEL_LABEL }))
    const afterCancel = { lines: linesOf(card()), records: recordsAnswered() }
    const delivered = eventsDelivered.mock.calls.length
    await userEvent.click(button(CHANGE_ANSWER_LABEL))
    await userEvent.click(screen.getByRole('button', { name: 'Change answer' }))

    // Assert
    expect({
      combinedRecord: answered.records[0],
      confirmLine,
      afterCancel,
      changedBy: eventsSince(delivered),
      records: recordsToTick(),
      focused: document.activeElement?.textContent,
    }).toEqual({
      combinedRecord:
        'Tyra BanksCombined | 1990-04-02 · female | Imported · pharmacy.har, lab.pdf, and clinic.har | Saved as new · 2 records combined into it',
      confirmLine: [
        "You are asked about these records again. The combined record's JSON, kept as an edit to Tyra Banks from pharmacy.har, will be lost, with any change you made to it.",
      ],
      afterCancel: answered,
      changedBy: ['SamePersonAnswerTakenBack'],
      records: RECORDS_AT_FIRST,
      focused: 'Are these the same person?',
    })
  })

  it('asks again at once on Change, in one step, when the records were kept separate', async () => {
    renderQuestion(fourFiles)
    await userEvent.click(button(KEEP_SEPARATE_LABEL))
    const delivered = eventsDelivered.mock.calls.length

    await userEvent.click(button(CHANGE_ANSWER_LABEL))

    expect({
      asked: screen.queryByRole('dialog') !== null,
      changedBy: eventsSince(delivered),
      records: recordsToTick(),
    }).toEqual({
      asked: false,
      changedBy: ['SamePersonAnswerTakenBack'],
      records: RECORDS_AT_FIRST,
    })
  })

  it('ticks none when two of those likely to be one were born on different days, and says of each which', () => {
    renderQuestion([
      personIn('hospital.har', { birthDate: '1985-07-01', healthCard: '5550001111' }),
      personIn('imaging.har', { healthCard: '5550001111', chart: 'N-4' }),
      personIn('walk-in.har', { birthDate: '1958-01-20', chart: 'N-4' }),
    ])

    expect({ line: linesOf(card())[0], records: recordsToTick() }).toEqual({
      line: '3 Patient records may be Tyra Banks. None starts ticked, because hospital.har and walk-in.har have different birth dates.',
      records: [
        'Tyra Banks | 1985-07-01 | Imported · hospital.har | Same health card number and name as imaging.har, with no birth date to compare | Different birth date from walk-in.har',
        'Tyra Banks | No birth date | Imported · imaging.har | Same health card number and name as hospital.har, with no birth date to compare',
        'Tyra Banks | 1958-01-20 | Imported · walk-in.har | Same identifier and name as imaging.har, with no birth date to compare | Different birth date from hospital.har',
      ],
    })
  })

  it('ticks none when the records fall into two people, and says so', () => {
    renderQuestion([
      personIn('a.har', { birthDate: '1990-04-02', healthCard: '1234567890' }),
      personIn('b.har', { birthDate: '1990-04-02', healthCard: '1234567890' }),
      personIn('c.har', {}),
      personIn('d.har', { birthDate: '1962-11-30', healthCard: '8870123456' }),
      personIn('e.har', { birthDate: '1962-11-30', healthCard: '8870123456' }),
    ])

    expect({
      line: linesOf(card())[0],
      ticked: recordsToTick().filter((record) => record.startsWith('x')),
    }).toEqual({
      line: '5 Patient records may be Tyra Banks. They look like 2 different people, so none starts ticked.',
      ticked: [],
    })
  })

  it('asks about a doctor several files name, all ticked, by the fullest of the names', () => {
    const doctor = { resourceType: 'Practitioner', family: 'Smith' } as const
    renderQuestion([
      personIn('march.har', { ...doctor, given: [] }),
      personIn('june.har', { ...doctor, given: ['John'] }),
    ])

    expect({
      title: within(card()).getByRole('heading', { level: 3 }).textContent,
      line: linesOf(card())[0],
      records: recordsToTick(),
    }).toEqual({
      title: 'Are these the same practitioner?',
      line: '2 Practitioner records may be John Smith. The likely ones start ticked.',
      records: [
        'x Smith | Imported · march.har | Same family name',
        'x John Smith | Imported · june.har | Same family name',
      ],
    })
  })

  describe('with two records that share an identifier but are evidently two people’s', () => {
    const tyra = personIn('blood-test.har', { birthDate: '1990-04-02', healthCard: '1234567890' })
    const nadia = { family: 'Okafor', given: ['Nadia'] } as const
    /** The card's warnings, the glyph and the screen reader's word left off. */
    const warnings = (): readonly string[] =>
      within(card())
        .queryAllByRole('status')
        .map(({ textContent }) => textContent.replace(/^!Warning: /u, ''))

    it.each([
      [
        'names at odds, on a health card',
        [
          tyra,
          personIn('x-ray.har', { ...nadia, birthDate: '1990-04-02', healthCard: '1234567890' }),
        ],
        [
          'Tyra Banks from blood-test.har and Nadia Okafor from x-ray.har have the same health card number, but different names. One file may have the wrong health card number. Check before you combine or import them.',
        ],
      ],
      [
        'birth dates at odds, on another identifier',
        [
          personIn('a.har', { birthDate: '1990-04-02', chart: 'C-9' }),
          personIn('b.har', { birthDate: '1985-07-01', chart: 'C-9' }),
        ],
        [
          'Tyra Banks from a.har and Tyra Banks from b.har have the same identifier, but different birth dates. One file may have the wrong identifier. Check before you combine or import them.',
        ],
      ],
      [
        'both at odds, and two pairs',
        [
          tyra,
          personIn('x-ray.har', { ...nadia, birthDate: '1985-07-01', healthCard: '1234567890' }),
          personIn('clinic.har', { birthDate: '1990-04-02', healthCard: '1234567890' }),
        ],
        [
          'Tyra Banks from blood-test.har and Nadia Okafor from x-ray.har have the same health card number, but different names and birth dates. Nadia Okafor from x-ray.har and Tyra Banks from clinic.har have the same health card number, but different names and birth dates. One file may have the wrong health card number. Check before you combine or import them.',
        ],
      ],
      ['none at odds', fourFiles, []],
    ])('warns before anything is ticked: %s', (_name, found, expected) => {
      renderQuestion(found)

      expect(warnings()).toEqual(expected)
    })

    it('says it once when the two are ticked, keeps saying it once they are kept separate, then of importing alone, and never shows the identifier', async () => {
      renderQuestion([
        tyra,
        personIn('x-ray.har', { ...nadia, birthDate: '1985-07-01', healthCard: '1234567890' }),
      ])

      const before = warnings()
      await tick('blood-test.har')
      await tick('x-ray.har')
      const whileTicked = warnings()
      await userEvent.click(button(KEEP_SEPARATE_LABEL))

      expect({
        warnedOfOne: before.length,
        sameWhileTicked: whileTicked,
        onceSeparate: warnings(),
        identifier: card().textContent.includes('1234567890'),
      }).toEqual({
        warnedOfOne: 1,
        sameWhileTicked: before,
        onceSeparate: before.map((warning) =>
          warning.replace(
            'Check before you combine or import them.',
            'Check before you import them.'
          )
        ),
        identifier: false,
      })
    })

    it('no longer says it once the reviewer has combined the two', async () => {
      renderQuestion([
        tyra,
        personIn('x-ray.har', { ...nadia, birthDate: '1985-07-01', healthCard: '1234567890' }),
      ])
      await tick('blood-test.har')
      await tick('x-ray.har')

      await combineTicked()

      expect({ answered: recordsAnswered().length, warnings: warnings() }).toEqual({
        answered: 2,
        warnings: [],
      })
    })
  })

  describe('with a record that goes to an existing record', () => {
    const stored = storedOf({
      resourceType: 'Patient',
      id: 's-1',
      name: [{ family: 'Banks', given: ['Tyra'] }],
      birthDate: '1990-04-02',
      identifier: [{ system: 'https://files.example/account', value: 'clinic.har' }],
    })
    const withExisting = [
      personIn('clinic.har', { birthDate: '1990-04-02', chart: 'C-9' }, Option.some(stored)),
      personIn('dentist.har', { given: ['T'], chart: 'C-9' }),
      personIn('optician.har', { given: ['T'], chart: 'V-2' }),
    ]

    it('lists it as one that cannot be ticked, saying where it goes, and offers its existing record for the other', () => {
      renderQuestion(withExisting.slice(0, 2))

      expect({
        line: linesOf(card())[0],
        records: recordsToTick(),
        canTick: within(card())
          .getAllByRole<HTMLInputElement>('checkbox')
          .map(({ disabled }) => !disabled),
        answers: answers(),
      }).toEqual({
        line: '1 Patient record still needs your answer. One of these already goes to an existing record. Tick any others that are the same person to put them there too.',
        records: [
          "Tyra Banks | 1990-04-02 | Imported · clinic.har | Goes into the existing record Tyra Banks | Same identifier | Can't be ticked: an existing record has its identifier",
          'T Banks | No birth date | Imported · dentist.har | Same identifier',
        ],
        canTick: [false, true],
        answers: [KEEP_SEPARATE_LABEL, 'Use the existing record Tyra Banks (disabled)'],
      })
    })

    it('offers both to combine and to use the existing record once two others can be ticked', async () => {
      renderQuestion(withExisting)

      await tick('dentist.har')
      const oneTicked = answers()
      await tick('optician.har')

      expect({ oneTicked, twoTicked: answers() }).toEqual({
        oneTicked: [
          KEEP_SEPARATE_LABEL,
          'Use the existing record Tyra Banks',
          `${TICK_TWO_OR_MORE_LABEL} (disabled)`,
        ],
        twoTicked: [
          KEEP_SEPARATE_LABEL,
          'Use the existing record Tyra Banks',
          CHECK_COMBINED_RECORD_LABEL,
        ],
      })
    })

    it('puts the ticked record with the existing one and saves the one left as new in one step, says so, and takes both back on Change', async () => {
      // Arrange
      renderQuestion(withExisting)
      const atFirst = recordsToTick()
      await tick('dentist.har')

      // Act
      await userEvent.click(button('Use the existing record Tyra Banks'))
      const joined = {
        line: linesOf(card())[0],
        focused: document.activeElement?.textContent,
        answeredBy: eventsSince(0),
      }
      const delivered = eventsDelivered.mock.calls.length
      await userEvent.click(button(CHANGE_ANSWER_LABEL))

      // Assert
      expect({ joined, changedBy: eventsSince(delivered), toTickAgain: recordsToTick() }).toEqual({
        joined: {
          line: '2 records go into the existing record Tyra Banks. 1 record is saved as new.',
          focused: 'Same person: Tyra Banks, apart from 1 record',
          answeredBy: ['SamePersonAnswered'],
        },
        changedBy: ['SamePersonAnswerTakenBack'],
        toTickAgain: atFirst,
      })
    })
  })

  describe('with a record that may be an existing one', () => {
    const uncertain = personIn('clinic.har', { birthDate: '1990-04-02', chart: 'C-9' })
    const found: readonly Found[] = [
      [
        uncertain[0],
        fuzzyMatches(
          probableMatch(
            storedOf({
              resourceType: 'Patient',
              id: 's-1',
              name: [{ family: 'Banks', given: ['Tyra'] }],
              birthDate: '1990-04-02',
            })
          )
        ),
      ],
      personIn('dentist.har', { given: ['T'], chart: 'C-9' }),
    ]

    const RECORDS_TICKED_AT_FIRST = [
      'x Tyra Banks | 1990-04-02 | Imported · clinic.har | Same identifier | May also match an existing record: it has its own card below',
      'x T Banks | No birth date | Imported · dentist.har | Same identifier',
    ]

    it('gives that record its own card too, under the question, which says so and offers its server record beside combining the two', () => {
      renderQuestion(found)

      expect({ cards: cardTitles(), records: recordsToTick(), answers: answers() }).toEqual({
        cards: [
          'Are these the same person?',
          'Select a Patient record for Tyra Banks from clinic.har',
        ],
        records: RECORDS_TICKED_AT_FIRST,
        answers: [
          KEEP_SEPARATE_LABEL,
          'Use the existing record Tyra Banks',
          CHECK_COMBINED_RECORD_LABEL,
        ],
      })
    })

    it('puts both into the server record in one step, leaving one card for the person and nothing to decide', async () => {
      renderQuestion(found)

      await userEvent.click(button('Use the existing record Tyra Banks'))

      expect({
        answeredBy: eventsSince(0),
        asked: screen.queryByRole('dialog') !== null,
        cards: cardTitles(),
        line: linesOf(card())[0],
        decisionsToMake: decisionsToMake(),
      }).toEqual({
        answeredBy: ['SamePersonAnswered'],
        asked: false,
        cards: ['Same person: Tyra Banks'],
        line: '2 records go into the existing record Tyra Banks.',
        decisionsToMake: null,
      })
    })

    it('combines both as new in one step, the check saying it is not the server record, leaving one card for the person and nothing to decide', async () => {
      // Arrange
      renderQuestion(found)
      await userEvent.click(button(CHECK_COMBINED_RECORD_LABEL))
      const dialog = screen.getByRole('dialog')
      const savedAsNew = within(dialog).getByText(/^This is saved as a new record/u)
      const aboveButtons = savedAsNew.textContent
      const isAboveButtons =
        (savedAsNew.compareDocumentPosition(
          within(dialog).getByRole('button', { name: COMBINE_RECORDS_LABEL })
        ) &
          Node.DOCUMENT_POSITION_FOLLOWING) >
        0

      // Act
      await userEvent.click(within(dialog).getByRole('button', { name: COMBINE_RECORDS_LABEL }))

      // Assert
      expect({
        aboveButtons,
        isAboveButtons,
        answeredBy: eventsSince(0),
        asked: screen.queryByRole('dialog') !== null,
        cards: cardTitles(),
        line: linesOf(card())[0],
        decisionsToMake: decisionsToMake(),
      }).toEqual({
        aboveButtons: 'This is saved as a new record, not as Tyra Banks, already on the server.',
        isAboveButtons: true,
        answeredBy: ['SamePersonAnswered'],
        asked: false,
        cards: ['Same person: Tyra Banks'],
        line: '2 records are combined into one, which is saved as new.',
        decisionsToMake: null,
      })
    })

    it.each([
      [
        'into the server record',
        () => userEvent.click(button('Use the existing record Tyra Banks')),
      ],
      ['combined as new', combineTicked],
    ])(
      'asks again on Change after an answer %s, in one step, with the first ticks and the record’s own card back',
      async (_name, answer) => {
        // Arrange
        renderQuestion(found)
        await answer()
        const delivered = eventsDelivered.mock.calls.length

        // Act
        await userEvent.click(button(CHANGE_ANSWER_LABEL))
        const confirm = screen.queryByRole('dialog')
        if (confirm !== null) {
          await userEvent.click(within(confirm).getByRole('button', { name: 'Change answer' }))
        }

        // Assert
        expect({
          changedBy: eventsSince(delivered),
          records: recordsToTick(),
          cards: cardTitles(),
        }).toEqual({
          changedBy: ['SamePersonAnswerTakenBack'],
          records: RECORDS_TICKED_AT_FIRST,
          cards: [
            'Are these the same person?',
            'Select a Patient record for Tyra Banks from clinic.har',
          ],
        })
      }
    )

    it('says above its buttons why both cannot go into the server record when that is the server’s record of another record of the import, and does not offer it', () => {
      const nadia: Found = [
        incomingRecordOf(
          {
            resourceType: 'Patient',
            name: [{ family: 'Okafor', given: ['Nadia'] }],
            identifier: [{ system: 'https://files.example/account', value: 'export.har' }],
          },
          'export.har',
          'export.har',
          { _tag: 'Minted', id: 's-1' }
        ),
        ResourceMatch.NothingFound(),
      ]
      renderQuestion([...found, nadia])

      const refusal = within(card())
        .getAllByRole('status')
        .map(({ textContent }) => textContent.replace(/^!Warning: /u, ''))
      expect({
        refusal,
        isAboveButtons:
          (within(card())
            .getAllByRole('status')
            .at(-1)
            ?.compareDocumentPosition(button(KEEP_SEPARATE_LABEL)) ?? 0) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        answers: answers(),
      }).toEqual({
        refusal: [
          "Tyra Banks is the server's record of Nadia Okafor from export.har, which this import also brings, so the ticked records can't go into it. To put them there, choose the files again.",
        ],
        isAboveButtons: Node.DOCUMENT_POSITION_FOLLOWING,
        answers: [
          KEEP_SEPARATE_LABEL,
          'Use the existing record Tyra Banks (disabled)',
          CHECK_COMBINED_RECORD_LABEL,
        ],
      })
    })

    it('does not put that record into the server record here when it is ticked alone: its own card says where it goes', async () => {
      renderQuestion(found)

      await tick('dentist.har')

      expect(answers()).toEqual([
        KEEP_SEPARATE_LABEL,
        'Use the existing record Tyra Banks (disabled)',
        `${TICK_TWO_OR_MORE_LABEL} (disabled)`,
      ])
    })

    it('lists that record, once decided on its own card, as one that cannot be ticked, saying where it goes, and asks of the other alone, no longer offering the server record it said it is not', async () => {
      // Arrange
      renderQuestion(found)
      const clinicCard = screen.getByRole('region', {
        name: /^Select a Patient record for Tyra Banks from clinic\.har/u,
      })

      // Act
      await userEvent.click(within(clinicCard).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))

      // Assert
      expect({
        lines: linesOf(card()),
        records: recordsToTick(),
        canTick: within(card())
          .getAllByRole<HTMLInputElement>('checkbox')
          .map(({ disabled }) => !disabled),
        answers: answers(),
      }).toEqual({
        lines: [
          '1 Patient record still needs your answer.',
          'Records left unticked are saved as new.',
        ],
        records: [
          `Tyra Banks | 1990-04-02 | Imported · clinic.har | Saved as new | Same identifier | ${DECIDED_ON_ITS_OWN_CARD_LINE}`,
          'T Banks | No birth date | Imported · dentist.har | Same identifier',
        ],
        canTick: [false, true],
        answers: [KEEP_SEPARATE_LABEL],
      })
    })

    it('says that record is decided on its own card when it is left unticked, and once the other is kept separate says neither that they are separate people nor that it is saved', async () => {
      // Arrange
      renderQuestion(found)

      // Act
      await tick('clinic.har')
      const leftUnticked = linesOf(card()).at(-1)
      await userEvent.click(button(KEEP_SEPARATE_LABEL))

      // Assert
      expect({
        leftUnticked,
        title: within(card()).getByRole('heading', { level: 3 }).textContent,
        lines: linesOf(card()),
        where: recordsAnswered().map((line) => line.split(' | ').at(-1)),
      }).toEqual({
        leftUnticked:
          'Records left unticked are saved as new, apart from clinic.har, which you decide on its own card below.',
        title: 'Each decided on its own',
        lines: ['1 record needs a decision below. 1 record is saved as new.'],
        where: ['Needs a decision', 'Saved as new'],
      })
    })
  })

  describe('with records combined by hand into one the server may hold', () => {
    const storedTyra = storedOf({
      resourceType: 'Patient',
      id: 's-1',
      name: [{ family: 'Banks', given: ['Tyra'] }],
      birthDate: '1990-04-02',
    })
    const found: readonly Found[] = [
      personIn('dentist.har', { given: ['T'], chart: 'C-9' }),
      [
        personIn('clinic.har', { birthDate: '1990-04-02', chart: 'C-9' })[0],
        fuzzyMatches(probableMatch(storedTyra)),
      ],
    ]
    /** The card of the kept record, the one the other is combined into. */
    const keptCard = (): HTMLElement =>
      screen.getByRole('region', {
        name: /^Select a Patient record for T Banks from dentist\.har/u,
      })
    /** The kept record's option that sends it into that server record. */
    const intoStoredTyra = (): HTMLInputElement =>
      within(keptCard()).getByRole<HTMLInputElement>('radio', {
        name: 'Use this existing record',
        description: /Tyra Banks/u,
      })

    it('gives the kept record a card of its own that says which combined record the server may hold, and none to the record combined into it, where the write bar goes to decide it', async () => {
      // Arrange
      renderQuestion(found)
      await combineByHand(['dentist.har', 'clinic.har'])

      // Act
      await userEvent.click(screen.getByRole('button', { name: decisionsToMakeLabel(1) }))

      // Assert
      expect({
        cards: cardTitles(),
        line: linesOf(card())[0],
        meta: linesOf(keptCard())[0],
        offered: intoStoredTyra().checked,
        scrolledTo: scrollIntoView.mock.contexts,
        focused: document.activeElement,
      }).toEqual({
        cards: [
          'Same person: T Banks',
          'Select a Patient record for T Banks from dentist.harCombined',
        ],
        line: '2 records are combined into one, which needs a decision.',
        meta: 'Not selected · Tyra Banks from clinic.har, combined into it, may already be on the server',
        offered: false,
        scrolledTo: [keptCard()],
        focused: within(keptCard()).getAllByRole('radio')[0],
      })
    })

    it('sends both records into the server record picked on the kept record’s card, once the reviewer agrees to lose the combined record’s JSON', async () => {
      renderQuestion(found)
      await combineByHand(['dentist.har', 'clinic.har'])

      await userEvent.click(intoStoredTyra())
      const confirm = screen.getByRole('dialog', { name: "Remove the combined record's JSON?" })
      await userEvent.click(within(confirm).getByRole('button', { name: 'Change and remove JSON' }))

      expect({ line: linesOf(card())[0], decisionsToMake: decisionsToMake() }).toEqual({
        line: '2 records are combined into one, which goes into the existing record Tyra Banks.',
        decisionsToMake: null,
      })
    })

    it('hands focus to the question’s title, which says where they go, when Save as new on the kept record’s card takes that card away', async () => {
      // Arrange
      renderQuestion(found)
      await combineByHand(['dentist.har', 'clinic.har'])

      // Act
      await userEvent.click(within(keptCard()).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))

      // Assert
      expect({
        cards: cardTitles(),
        line: linesOf(card())[0],
        focused: document.activeElement,
      }).toEqual({
        cards: ['Same person: T Banks'],
        line: '2 records are combined into one, which is saved as new.',
        focused: within(card()).getByRole('heading', { level: 3 }),
      })
    })
  })

  describe('with a record from outside the question combined by hand into one it asks about, which the server may hold as another', () => {
    /** The server's Patient `id`, named `given` `family`. */
    const storedPatient = (id: string, given: string, family: string): FhirResourceWithId =>
      storedOf({ resourceType: 'Patient', id, name: [{ family, given: [given] }] })
    const nadia: Found = [
      personIn('export.har', { family: 'Okafor', given: ['Nadia'], birthDate: '1985-01-01' })[0],
      fuzzyMatches(probableMatch(storedPatient('s-9', 'Nadia', 'Okafor'))),
    ]
    const found: readonly Found[] = [
      [
        personIn('clinic.har', { birthDate: '1990-04-02', chart: 'C-9' })[0],
        fuzzyMatches(probableMatch(storedPatient('s-1', 'Tyra', 'Banks'))),
      ],
      personIn('dentist.har', { given: ['T'], chart: 'C-9' }),
      nadia,
    ]
    const [clinic] = found
    if (clinic === undefined) throw new Error('The clinic’s Tyra is imported')
    /** The import, with the export's Nadia combined by hand into the clinic's Tyra. */
    const nadiaCombinedByHand = (): ImportPlan.Type =>
      Either.getOrThrow(
        combineIncomingRecords(suggestedPlanOf(found), {
          terminal: keyOfFound(clinic),
          otherConstituents: [keyOfFound(nadia)],
          editOfTerminal: Option.none(),
        })
      )

    it('says before Combine, above its buttons, that the combined record is not the server record offered and needs a decision, then says so of it once answered, never that it is saved as new', async () => {
      // Arrange
      renderPlan(nadiaCombinedByHand())
      await userEvent.click(button(CHECK_COMBINED_RECORD_LABEL))
      const dialog = screen.getByRole('dialog')
      const aboveButtons = within(dialog).getByText(/^This is not/u)
      const isAboveButtons =
        (aboveButtons.compareDocumentPosition(
          within(dialog).getByRole('button', { name: COMBINE_RECORDS_LABEL })
        ) &
          Node.DOCUMENT_POSITION_FOLLOWING) >
        0
      const said = aboveButtons.textContent

      // Act
      await userEvent.click(within(dialog).getByRole('button', { name: COMBINE_RECORDS_LABEL }))

      // Assert
      expect({
        said,
        isAboveButtons,
        cards: cardTitles(),
        line: linesOf(card())[0],
        where: recordsAnswered().map((line) => line.split(' | ').at(-1)),
        decisionsToMake: decisionsToMake()?.textContent,
      }).toEqual({
        said: 'This is not Tyra Banks, already on the server, but a record combined into it may be another: it needs a decision on its own card.',
        isAboveButtons: true,
        cards: [
          'Same person: Tyra Banks',
          'Select a Patient record for Tyra Banks from clinic.harCombined',
          'Select a Patient record for Nadia Okafor from export.har',
        ],
        line: '3 records are combined into one, which needs a decision.',
        where: [
          'Needs a decision · 2 records combined into it',
          'Combined into Tyra Banks from clinic.har, which needs a decision',
        ],
        decisionsToMake: decisionsToMakeLabel(1),
      })
    })
  })

  describe('with a record the question lists for its own server match, combined by hand only with a record from outside the question', () => {
    /** The server's Patient `id`, named `given` `family`. */
    const storedPatient = (id: string, given: string, family: string): FhirResourceWithId =>
      storedOf({ resourceType: 'Patient', id, name: [{ family, given: [given] }] })
    const clinic: Found = [
      personIn('clinic.har', { birthDate: '1990-04-02', chart: 'C-9' })[0],
      fuzzyMatches(probableMatch(storedPatient('s-1', 'Tyra', 'Banks'))),
    ]
    const nadia: Found = [
      personIn('export.har', { family: 'Okafor', given: ['Nadia'], birthDate: '1985-01-01' })[0],
      fuzzyMatches(probableMatch(storedPatient('s-9', 'Nadia', 'Okafor'))),
    ]
    const found: readonly Found[] = [
      clinic,
      personIn('dentist.har', { given: ['T'], chart: 'C-9' }),
      nadia,
    ]
    /** The import, with `combined` combined by hand into `kept`. */
    const combinedByHand = (kept: Found, combined: Found): ImportPlan.Type =>
      Either.getOrThrow(
        combineIncomingRecords(suggestedPlanOf(found), {
          terminal: keyOfFound(kept),
          otherConstituents: [keyOfFound(combined)],
          editOfTerminal: Option.none(),
        })
      )
    /** The clinic's Tyra's own card. */
    const clinicCard = (): HTMLElement =>
      screen.getByRole('region', {
        name: /^Select a Patient record for Tyra Banks from clinic\.har/u,
      })

    it('keeps the clinic’s card once it is saved as new there, and lists it as decided on that card, never as answered, with no Change', async () => {
      // Arrange
      renderPlan(combinedByHand(clinic, nadia))

      // Act
      await userEvent.click(within(clinicCard()).getByRole('radio', { name: SAVE_AS_NEW_LABEL }))

      // Assert
      expect({
        cards: cardTitles(),
        lines: linesOf(card()),
        records: recordsToTick(),
        answered: recordsAnswered(),
        answers: answers(),
      }).toEqual({
        cards: [
          'Are these the same person?',
          'Select a Patient record for Tyra Banks from clinic.har',
          'Select a Patient record for Nadia Okafor from export.har',
        ],
        lines: [
          '1 Patient record still needs your answer.',
          'Records left unticked are saved as new.',
        ],
        records: [
          `Tyra Banks | 1990-04-02 | Imported · clinic.har and export.har | Saved as new | Same identifier | ${DECIDED_ON_ITS_OWN_CARD_LINE}`,
          'T Banks | No birth date | Imported · dentist.har | Same identifier',
        ],
        answered: [],
        answers: [KEEP_SEPARATE_LABEL],
      })
    })

    it('lists the clinic’s Tyra, combined into the export’s Nadia, as decided on Nadia’s card, saying where it goes, never as answered, with no Change', () => {
      renderPlan(combinedByHand(nadia, clinic))

      expect({
        cards: cardTitles(),
        lines: linesOf(card()),
        records: recordsToTick(),
        answered: recordsAnswered(),
        answers: answers(),
      }).toEqual({
        cards: [
          'Are these the same person?',
          'Select a Patient record for Nadia Okafor from export.har',
        ],
        lines: [
          '1 Patient record still needs your answer.',
          'Records left unticked are saved as new.',
        ],
        records: [
          `Tyra Banks | 1990-04-02 | Imported · clinic.har | Combined into Nadia Okafor from export.har, which needs a decision | Same identifier | ${DECIDED_WITH_RECORD_COMBINED_INTO_LINE}`,
          'T Banks | No birth date | Imported · dentist.har | Same identifier',
        ],
        answered: [],
        answers: [KEEP_SEPARATE_LABEL],
      })
    })
  })

  describe('asked again after the record the others were combined into is reset', () => {
    const people = [
      personIn('a.har', { birthDate: '1990-04-02', healthCard: '1234567890' }),
      personIn('b.har', {
        birthDate: '1990-04-02',
        healthCard: '1234567890',
        fields: { gender: 'female' },
      }),
    ]
    const reopened = (): ImportPlan.Type => {
      const plan = suggestedPlanOf(people)
      return ImportPlan.reset(saidToBeOne(plan, people), [keyOfFound(people[0])])
    }

    it('asks about both again, the likely ones ticked as when first asked', () => {
      renderPlan(reopened())

      expect({
        title: within(card()).getByRole('heading', { level: 3 }).textContent,
        records: recordsToTick(),
      }).toEqual({
        title: 'Are these the same person?',
        records: [
          'x Tyra Banks | 1990-04-02 · female | Imported · a.har and b.har | Same health card number, name and birth date',
          'x Tyra Banks | 1990-04-02 · female | Imported · b.har | Same health card number, name and birth date',
        ],
      })
    })

    it('checks the record its answer makes: each record as its own file states it, and the combined JSON it replaces', async () => {
      renderPlan(reopened())

      await userEvent.click(button(CHECK_COMBINED_RECORD_LABEL))
      const dialog = screen.getByRole('dialog')

      expect({
        sources: within(dialog)
          .getAllByRole<HTMLTextAreaElement>('textbox')
          .filter(({ readOnly }) => readOnly)
          .map(
            ({ value }) =>
              Schema.decodeUnknownSync(
                Schema.parseJson(Schema.Struct({ gender: Schema.optional(Schema.String) }))
              )(value).gender ?? null
          ),
        replaces: within(dialog).queryByText(/replaces/u)?.textContent ?? null,
      }).toEqual({
        sources: [null, 'female'],
        replaces: 'Warning: This JSON replaces your edits to 1 of these records.',
      })
    })
  })

  it('names the person its records are combined into by the combined record’s name, as the reviewer wrote it', () => {
    // Arrange
    const people = fourFiles.slice(1, 3)
    const plan = suggestedPlanOf(people)
    const recordsToCombine = Option.getOrThrow(recordsToCombineOf(plan, people.map(keyOfFound)))
    const { synthesized } = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
    const renamed = Schema.decodeUnknownSync(FhirResourceSchema)({
      ...Schema.encodeSync(FhirResourceSchema)(synthesized),
      name: [{ family: 'Banks', given: ['Tyra', 'Jane'] }],
    })

    // Act
    renderPlan(
      Either.getOrThrow(
        applySamePersonAnswer(plan, {
          onePerson: Option.some(
            OnePerson.CombinedAsNew({ ...recordsToCombine, editOfTerminal: Option.some(renamed) })
          ),
          savedAsNew: [],
        })
      )
    )

    // Assert
    expect(within(card()).getByRole('heading', { level: 3 }).textContent).toBe(
      'Same person: Tyra Jane Banks'
    )
  })

  describe('with results that name a person by an identifier two records have', () => {
    const result = (fileName: string): Found => [
      incomingRecordOf(
        {
          resourceType: 'Observation',
          status: 'final',
          code: { text: 'Hemoglobin A1c' },
          identifier: [{ system: 'https://results.example/id', value: fileName }],
          subject: {
            type: 'Patient',
            identifier: {
              system: HealthCardIdentifier.HealthCardNumberSystem.ON,
              value: '1234567890',
            },
          },
        },
        `result-${fileName}`,
        fileName
      ),
      ResourceMatch.NothingFound(),
    ]
    const withResult = [...fourFiles, result('pharmacy-results.har')]
    const unlinked = (): readonly string[] =>
      within(card())
        .queryAllByRole('status')
        .filter(({ textContent }) => textContent.includes('linked'))
        .map(({ textContent }) => textContent)

    it('names the result left linked to no one once they are kept separate, never the identifier', async () => {
      renderQuestion(withResult)
      const whileAsked = unlinked()

      await userEvent.click(button(KEEP_SEPARATE_LABEL))

      expect({
        whileAsked,
        once: unlinked(),
        identifier: card().textContent.includes('1234567890'),
        aboveChange:
          (within(card())
            .getAllByRole('status')
            .at(-1)
            ?.compareDocumentPosition(button(CHANGE_ANSWER_LABEL)) ?? 0) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      }).toEqual({
        whileAsked: [],
        once: [
          "!Warning: 1 record isn't linked to any person. Its file names the person only by an identifier that more than one of these records has. It is linked once every record with that identifier is combined into one, or goes into one existing record.Hemoglobin A1c from pharmacy-results.har",
        ],
        identifier: false,
        aboveChange: Node.DOCUMENT_POSITION_FOLLOWING,
      })
    })

    it('names none once every record with the identifier is in one record', async () => {
      renderQuestion(withResult)

      await combineTicked()
      await userEvent.click(button(KEEP_SEPARATE_LABEL))

      expect({ answered: recordsAnswered().length, unlinked: unlinked() }).toEqual({
        answered: 4,
        unlinked: [],
      })
    })
  })

  describe('with two records already sent to two existing records', () => {
    const storedOfId = (id: string): FhirResourceWithId =>
      storedOf({ resourceType: 'Patient', id, name: [{ family: 'Banks', given: ['Tyra'] }] })
    const found: readonly Found[] = [
      personIn('dentist.har', { given: ['T'], chart: 'C-9' }),
      [personIn('clinic.har', { chart: 'C-9' })[0], fuzzyMatches(probableMatch(storedOfId('s-1')))],
      [
        personIn('hospital.har', { chart: 'C-9' })[0],
        fuzzyMatches(probableMatch(storedOfId('s-2'))),
      ],
    ]
    const sentApart = (): ImportPlan.Type =>
      [storedOfId('s-1'), storedOfId('s-2')].reduce(
        (plan, existing, index) =>
          ImportPlan.choose(
            plan,
            [keyOfFound(found[index + 1] ?? found[0])],
            RecordChoice.mergeTakingNoField(existing)
          ),
        suggestedPlanOf(found)
      )

    it('lists both as decided on their own cards, which cannot be ticked, each saying where it goes, and asks of the other alone', () => {
      renderPlan(sentApart())

      expect({
        line: linesOf(card())[0],
        records: recordsToTick(),
        canTick: within(card())
          .getAllByRole<HTMLInputElement>('checkbox')
          .map(({ disabled }) => !disabled),
        answers: answers(),
      }).toEqual({
        line: '1 Patient record still needs your answer. Some of these already go to an existing record. Tick any others that are the same person to put them there too.',
        records: [
          'T Banks | No birth date | Imported · dentist.har | Same identifier as clinic.har',
          `Tyra Banks | No birth date | Imported · clinic.har | Goes into the existing record Tyra Banks | Same identifier as dentist.har | ${DECIDED_ON_ITS_OWN_CARD_LINE}`,
          `Tyra Banks | No birth date | Imported · hospital.har | Goes into the existing record Tyra Banks | Same identifier as dentist.har | ${DECIDED_ON_ITS_OWN_CARD_LINE}`,
        ],
        canTick: [true, false, false],
        answers: [
          KEEP_SEPARATE_LABEL,
          'Use the existing record Tyra Banks, No birth date (disabled)',
          'Use the existing record Tyra Banks, No birth date (disabled)',
        ],
      })
    })
  })

  describe('with two existing records of one name the person may be', () => {
    const storedTyraOf = (id: string, birthDate: string, account: string): FhirResourceWithId =>
      storedOf({
        resourceType: 'Patient',
        id,
        name: [{ family: 'Banks', given: ['Tyra'] }],
        birthDate,
        identifier: [{ system: 'https://files.example/account', value: account }],
      })

    it('offers both, telling them apart, and ticks nothing by itself', () => {
      renderQuestion([
        personIn(
          'clinic.har',
          { birthDate: '1990-04-02' },
          Option.some(storedTyraOf('s-1', '1990-04-02', 'clinic.har'))
        ),
        personIn(
          'hospital.har',
          { birthDate: '1962-11-30' },
          Option.some(storedTyraOf('s-2', '1962-11-30', 'hospital.har'))
        ),
        personIn('pharmacy.har', {}),
      ])

      expect({
        line: linesOf(card())[0],
        ticked: recordsToTick().filter((record) => record.startsWith('x')),
        answers: answers(),
      }).toEqual({
        line: '1 Patient record still needs your answer. Some of these already go to an existing record. Tick any others that are the same person to put them there too.',
        ticked: [],
        answers: [
          KEEP_SEPARATE_LABEL,
          'Use the existing record Tyra Banks, 1990-04-02 (disabled)',
          'Use the existing record Tyra Banks, 1962-11-30 (disabled)',
        ],
      })
    })
  })

  it('disables every control while the write is in flight, asked and answered', () => {
    renderQuestion(fourFiles, true)

    const enabled = [
      ...within(card()).getAllByRole<HTMLButtonElement>('button'),
      ...within(card()).getAllByRole<HTMLInputElement>('checkbox'),
    ].filter((control) => !control.matches(':disabled'))
    expect(enabled).toEqual([])
  })
})
