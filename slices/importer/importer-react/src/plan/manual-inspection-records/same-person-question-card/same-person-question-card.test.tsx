import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  ImportPlan,
  type IncomingRecord,
  IncomingResource,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { type JSX, useState } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../../native-dialog.test-helpers.ts'
import { ImportActionsProvider } from '../../import-actions-provider.tsx'
import { importActionsOf } from '../../plan-contexts.test-helpers.tsx'
import {
  askedPlanOf,
  batchOf,
  incomingRecordOf,
  READ_AT,
  tyraWire,
} from '../../plan.test-helpers.ts'
import { COMBINED_RECORD_JSON_LABEL } from '../../wording/plan-text.ts'
import {
  SAME_PERSON_QUESTION,
  TYPED_JSON_LOST_LINE,
} from '../../wording/same-person-question-text.ts'
import { WriteInFlightContext } from '../../write-in-flight-context.ts'
import { SamePersonQuestionCard } from './same-person-question-card.tsx'

/**
 * Covers the card of a same-person question over the Review machine: what it
 * lists and ticks, what it shows of the combined record, its one button, that
 * a change is the answer once answered, and what it asks before losing an
 * edit.
 */

stubNativeDialogPerTest()

afterEach(cleanup)

/** The identifiers of a record of `fileName`: its own, then the health card number several share. */
const cardUnder = (fileName: string): readonly object[] => [
  { system: `https://${fileName}.example/id`, value: '1' },
  {
    system: 'https://fhir.infoway-inforoute.ca/NamingSystem/ca-on-patient-hcn',
    value: '1234567890',
  },
]

/** Tyra as the file `fileName` brings her, with `fields` over her wire. */
const tyraOf = (fileName: string, fields: object = {}): IncomingRecord.Type =>
  incomingRecordOf(tyraWire(fields), 'Tyra Banks', fileName)

/** Tyra with no birth date, twice under one card number, and under another birth date. */
const fourTyras = {
  pharmacy: tyraOf('pharmacy.har', {
    birthDate: undefined,
    telecom: [{ system: 'phone', value: '555-0142' }],
  }),
  lab: tyraOf('lab.har', { gender: 'female', identifier: cardUnder('lab') }),
  clinic: tyraOf('clinic.har', { gender: 'other', identifier: cardUnder('clinic') }),
  otherLab: tyraOf('other-lab.har', { birthDate: '1962-11-30' }),
}

/** The plan that asks about {@link fourTyras}. */
const planOfFour = (): ImportPlan.Type => askedPlanOf(Object.values(fourTyras))

/**
 * The card of `plan`'s one question over a Review machine that takes every
 * event, its actions asking first as the page's do. It gives the plan as it
 * stands.
 */
const renderCard = (
  plan: ImportPlan.Type,
  { writeInFlight = false }: { readonly writeInFlight?: boolean } = {}
): {
  readonly planNow: () => ImportPlan.Type
  /** Read the files again: the plan asks about `records` afresh, the four Tyras unless given. */
  readonly readAgain: (records?: readonly IncomingRecord.Type[]) => void
} => {
  let current = ReviewMachine.startReviewing({ ...batchOf(plan), readAt: READ_AT, plan })
  let startAgain = (_records: readonly IncomingRecord.Type[]): void => {}
  const Host = (): JSX.Element => {
    const [state, setState] = useState(current)
    current = state
    startAgain = (records) => {
      const again = askedPlanOf(records)
      setState(ReviewMachine.startReviewing({ ...batchOf(again), readAt: READ_AT, plan: again }))
    }
    const [questionInPlan] = state.review.plan.samePersonQuestions
    if (questionInPlan === undefined) throw new Error('The plan asks one question')
    const take = (event: ReviewMachine.Event): void => {
      setState((before) => {
        const outcome = ReviewMachine.apply({ state: before, event })
        return outcome._tag === 'Continues' ? outcome.destination : before
      })
    }
    return (
      <ImportActionsProvider
        actions={importActionsOf({
          changeChoices: (event) => {
            take(event)
            return Promise.resolve('Changed')
          },
          confirmSamePersonAnswer: (key) => {
            take(ReviewMachine.Event.SamePersonAnswerConfirmed({ key }))
          },
        })}
        reviewMachineState={state}
      >
        <WriteInFlightContext value={writeInFlight}>
          <SamePersonQuestionCard
            review={state.review}
            questionInPlan={questionInPlan}
            domId="card"
          />
        </WriteInFlightContext>
      </ImportActionsProvider>
    )
  }
  render(<Host />)
  return {
    planNow: () => current.review.plan,
    readAgain: (records = Object.values(fourTyras)) => {
      act(() => {
        startAgain(records)
      })
    },
  }
}

const card = (): HTMLElement => screen.getByRole('region', { name: SAME_PERSON_QUESTION })
const box = (fileName: string): HTMLInputElement =>
  within(card()).getByRole('checkbox', { name: new RegExp(` from ${fileName}$`, 'u') })
/** The files of the records ticked, in order. */
const tickedFiles = (): readonly (string | undefined)[] =>
  within(card())
    .getAllByRole<HTMLInputElement>('checkbox')
    .filter(({ checked }) => checked)
    .map((checkbox) => checkbox.getAttribute('aria-label')?.replace(/^.* from /u, ''))
/** What describes the checkbox of the record of `fileName`. */
const detailOf = (fileName: string): readonly (string | null)[] =>
  [
    ...(document.getElementById(box(fileName).getAttribute('aria-describedby') ?? '')?.children ??
      []),
  ].map((line) => line.textContent)
const json = (): HTMLTextAreaElement => within(card()).getByLabelText(COMBINED_RECORD_JSON_LABEL)
/** Type `text` in the JSON, where focus stays. */
const typeJson = (text: string): void => {
  act(() => {
    json().focus()
  })
  fireEvent.change(json(), { target: { value: text } })
}
/** The combined record's lines, each its term, then its value and where it is from. */
const combinedFields = (): Readonly<Record<string, string | null>> =>
  Object.fromEntries(
    within(card())
      .queryAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent ?? null])
  )
const answerButton = (): HTMLButtonElement | null =>
  within(card()).queryByRole('button', { name: /^(?:Combine these|Keep)/u })
/** What `plan` holds of the answer: whose records are one person, whether their record is edited, and whether it is confirmed. */
const answerIn = (plan: ImportPlan.Type): object | undefined =>
  plan.samePersonQuestions.map(({ answer: { onePerson, editOfCombined }, isConfirmed }) => ({
    onePerson: Object.entries(fourTyras)
      .filter(([, record]) =>
        onePerson.some((key) => RecordKeyed.sameKey(key, RecordKeyed.keyOf(record)))
      )
      .map(([name]) => name),
    isEdited: Option.isSome(editOfCombined),
    isConfirmed,
  }))[0]
const withBirthDate = (text: string, birthDate: string): string =>
  text.replace('1990-01-02', birthDate)

/** Take focus from the JSON. */
const leaveJson = (): void => {
  act(() => {
    json().blur()
  })
}

describe('SamePersonQuestionCard', () => {
  it('asks of Practitioners alike, saying of each only what its file states', () => {
    const smithFrom = (fileName: string, given: readonly string[]): IncomingRecord.Type =>
      incomingRecordOf(
        { resourceType: 'Practitioner', name: [{ family: 'Smith', given, prefix: ['Dr'] }] },
        'Dr Smith',
        fileName
      )

    renderCard(askedPlanOf([smithFrom('a.har', ['Jo']), smithFrom('b.har', ['Jo'])]))

    expect({
      ticked: tickedFiles(),
      details: ['a.har', 'b.har'].map(detailOf),
      terms: Object.keys(combinedFields()),
      button: answerButton()?.textContent,
    }).toEqual({
      ticked: ['a.har', 'b.har'],
      details: [['a.har'], ['b.har']],
      terms: ['Name', 'Identifiers'],
      button: 'Combine these 2 records',
    })
  })

  it('lists each record with its birth date and gender, its file and its strongest reasons, the likely ones ticked', () => {
    renderCard(planOfFour())

    expect({
      ticked: tickedFiles(),
      details: ['pharmacy.har', 'lab.har', 'clinic.har', 'other-lab.har'].map(detailOf),
      button: answerButton()?.textContent,
      unticked: within(card()).queryByText(/unticked/u)?.textContent,
    }).toEqual({
      ticked: ['lab.har', 'clinic.har'],
      details: [
        ['No birth date · pharmacy.har'],
        ['1990-01-02 · female · lab.har', 'Same health card number as clinic.har'],
        ['1990-01-02 · other · clinic.har', 'Same health card number as lab.har'],
        ['1962-11-30 · other-lab.har', 'Different birth date from lab.har and clinic.har'],
      ],
      button: 'Combine these 2 records',
      unticked: 'The 2 unticked records are each their own person.',
    })
  })

  it('names records from one file by their names too', () => {
    renderCard(
      askedPlanOf([
        incomingRecordOf(tyraWire({ identifier: cardUnder('a') }), 'Tyra 1', 'a.har'),
        incomingRecordOf(tyraWire(), 'Tyra 2', 'a.har'),
        tyraOf('b.har', { identifier: cardUnder('b') }),
      ])
    )

    expect(detailOf('b.har').at(-1)).toBe('Same health card number as Tyra Banks from a.har')
  })

  it('shows what the ticked records make, each field with the files it is from, what it does not use, and the JSON closed', () => {
    renderCard(planOfFour())

    expect({
      fields: combinedFields(),
      notUsed: within(screen.getByRole('region', { name: 'Not used' }))
        .getAllByRole('listitem')
        .map((line) => line.textContent),
      isJsonOpen: json().closest('details')?.open,
    }).toEqual({
      fields: {
        Name: 'Tyra Banks · lab.har, clinic.har',
        'Birth date': '1990-01-02 · lab.har, clinic.har',
        Gender: 'female · lab.har',
        Identifiers: '3 · lab.har, clinic.har',
      },
      notUsed: ['gender: female is used; other from Tyra Banks from clinic.har is not.'],
      isJsonOpen: false,
    })
  })

  it('follows the ticks, and the plan with it, unconfirmed: the combined record, the button’s label and what becomes of the rest', async () => {
    const { planNow } = renderCard(planOfFour())
    const atFirst = answerIn(planNow())

    await userEvent.click(box('pharmacy.har'))
    const three = {
      contact: combinedFields()['Contact'],
      button: answerButton()?.textContent,
      unticked: within(card()).queryByText(/unticked/u)?.textContent,
    }
    await userEvent.click(box('pharmacy.har'))
    await userEvent.click(box('lab.har'))

    expect({
      atFirst,
      three,
      one: {
        answer: answerIn(planNow()),
        fields: combinedFields(),
        button: answerButton()?.textContent,
        unticked: within(card()).queryByText(/unticked/u),
      },
    }).toEqual({
      atFirst: { onePerson: ['lab', 'clinic'], isEdited: false, isConfirmed: false },
      three: {
        contact: 'phone 555-0142 · pharmacy.har',
        button: 'Combine these 3 records',
        unticked: 'The unticked record is its own person.',
      },
      one: {
        answer: { onePerson: ['clinic'], isEdited: false, isConfirmed: false },
        fields: {},
        button: 'Keep all 4 separate',
        unticked: null,
      },
    })
  })

  it('warns, above its button, when the ticked records have different birth dates, or names no one person goes by', async () => {
    const warning = (): string | undefined =>
      within(card())
        .queryAllByRole('status')
        .map(({ textContent }) => textContent)
        .find((text) => text.includes('ticked records have'))
    renderCard(planOfFour())
    const before = warning()
    await userEvent.click(box('other-lab.har'))
    const isAboveButton =
      within(card())
        .getByText(/different birth dates/u)
        .compareDocumentPosition(answerButton() ?? card()) === Node.DOCUMENT_POSITION_FOLLOWING
    const birthDates = warning()
    cleanup()
    renderCard(
      askedPlanOf([
        tyraOf('a.har', { identifier: cardUnder('a') }),
        tyraOf('b.har', {
          name: [{ family: 'Okoro', given: ['Nadia'] }],
          identifier: cardUnder('b'),
        }),
      ])
    )
    const names = { ticked: tickedFiles(), button: answerButton()?.textContent }
    await userEvent.click(box('a.har'))
    await userEvent.click(box('b.har'))

    expect({ before, birthDates, isAboveButton, names, named: warning() }).toEqual({
      before: undefined,
      birthDates:
        '!Warning: The ticked records have different birth dates: 1990-01-02 and 1962-11-30.',
      isAboveButton: true,
      names: { ticked: [], button: 'Keep both separate' },
      named: '!Warning: The ticked records have different names: Tyra Banks and Nadia Okoro.',
    })
  })

  it('holds an edit as it is typed, answers with it as the JSON is left, and confirms on its button, then says so in its place, focus on the title', async () => {
    const { planNow } = renderCard(planOfFour())
    typeJson(withBirthDate(json().value, '1990-01-03'))
    const typed = { answer: answerIn(planNow()), birthDate: combinedFields()['Birth date'] }
    leaveJson()
    const left = answerIn(planNow())

    await userEvent.click(answerButton() ?? card())

    const kept = ImportPlan.get(planNow(), RecordKeyed.keyOf(fourTyras.lab))
    expect({
      typed,
      left,
      answer: answerIn(planNow()),
      written: Option.map(kept, (entry) => {
        const resource = RecordReviewed.reviewedResourceOf(entry)
        return 'birthDate' in resource
          ? String(JSON.stringify(resource).includes('1990-01-03'))
          : ''
      }),
      button: answerButton(),
      says: within(card()).getByText(/Change the ticks/u).textContent,
      focused: document.activeElement?.textContent,
    }).toEqual({
      typed: {
        answer: { onePerson: ['lab', 'clinic'], isEdited: false, isConfirmed: false },
        birthDate: '1990-01-03 · edited',
      },
      left: { onePerson: ['lab', 'clinic'], isEdited: true, isConfirmed: false },
      answer: { onePerson: ['lab', 'clinic'], isEdited: true, isConfirmed: true },
      written: Option.some('true'),
      button: null,
      says: '✓ 2 records combined into one new person. Change the ticks to change this.',
      focused: SAME_PERSON_QUESTION,
    })
  })

  it('stays confirmed through each change after: a tick, and text that reads, while text that does not leaves the last that did', async () => {
    const { planNow } = renderCard(planOfFour())
    await userEvent.click(answerButton() ?? card())

    await userEvent.click(box('pharmacy.har'))
    const ticked = { answer: answerIn(planNow()), ticks: tickedFiles() }
    typeJson(withBirthDate(json().value, '1990-01-03'))
    typeJson('{ not json')
    leaveJson()
    const unreadable = {
      answer: answerIn(planNow()),
      error: within(card()).getByRole('alert').textContent.includes('not valid JSON'),
      says: within(card()).queryByText(/last version that could be used is imported/u) !== null,
      birthDate: combinedFields()['Birth date'],
    }

    expect({ ticked, unreadable }).toEqual({
      ticked: {
        answer: { onePerson: ['pharmacy', 'lab', 'clinic'], isEdited: false, isConfirmed: true },
        ticks: ['pharmacy.har', 'lab.har', 'clinic.har'],
      },
      unreadable: {
        answer: { onePerson: ['pharmacy', 'lab', 'clinic'], isEdited: true, isConfirmed: true },
        error: true,
        says: true,
        birthDate: '1990-01-03 · edited',
      },
    })
  })

  it('cannot be confirmed while the JSON does not read, or changes the resourceType or the identifiers', () => {
    renderCard(planOfFour())
    const seeded = json().value

    const shown = [
      '{ not json',
      seeded.replace('"Patient"', '"Practitioner"'),
      seeded.replace('1234567890', '1'),
      seeded,
    ].map((text) => {
      typeJson(text)
      return [answerButton()?.disabled, within(card()).queryAllByRole('alert').length]
    })

    expect(shown).toEqual([
      [true, 1],
      [true, 1],
      [true, 1],
      [false, 0],
    ])
  })

  it('asks before a tick rebuilds an edited combined record, and not before one that loses no edit', async () => {
    const { planNow } = renderCard(planOfFour())
    await userEvent.click(box('pharmacy.har'))
    const askedWithNoEdit = screen.queryByRole('dialog') !== null
    typeJson(withBirthDate(json().value, '1990-01-03'))

    await userEvent.click(box('pharmacy.har'))
    const dialog = screen.getByRole('dialog', { name: 'Rebuild the combined record?' })
    const says = within(dialog).queryByText(
      'Changing who’s included rebuilds this record. Your edits will be lost.'
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Go back' }))
    const afterGoBack = { ticks: tickedFiles(), birthDate: combinedFields()['Birth date'] }
    await userEvent.click(box('pharmacy.har'))
    await userEvent.click(screen.getByRole('button', { name: 'Rebuild' }))

    expect({
      askedWithNoEdit,
      says: says !== null,
      afterGoBack,
      afterRebuild: { ticks: tickedFiles(), birthDate: combinedFields()['Birth date'] },
      answer: answerIn(planNow()),
    }).toEqual({
      askedWithNoEdit: false,
      says: true,
      afterGoBack: {
        ticks: ['pharmacy.har', 'lab.har', 'clinic.har'],
        birthDate: '1990-01-03 · edited',
      },
      afterRebuild: {
        ticks: ['lab.har', 'clinic.har'],
        birthDate: '1990-01-02 · lab.har, clinic.har',
      },
      answer: { onePerson: ['lab', 'clinic'], isEdited: false, isConfirmed: false },
    })
  })

  it('asks before an answer removes an edit made in a record’s own sheet, and leaves the tick as it was on Cancel', async () => {
    // Arrange — confirmed, with the unticked pharmacy record edited in its sheet
    const edited = ImportPlan.setEdit(
      planOfFour(),
      RecordKeyed.keyOf(fourTyras.pharmacy),
      Option.some(IncomingResource.resourceOf(fourTyras.pharmacy))
    )
    const { planNow } = renderCard(edited)
    await userEvent.click(answerButton() ?? card())

    // Act
    await userEvent.click(box('pharmacy.har'))
    const dialog = screen.getByRole('dialog', { name: 'Remove your edits to 1 record?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    const cancelled = { ticks: tickedFiles(), answer: answerIn(planNow()) }
    await userEvent.click(box('pharmacy.har'))
    await userEvent.click(screen.getByRole('button', { name: 'Combine and remove edits' }))

    // Assert
    expect({ cancelled, confirmed: tickedFiles() }).toEqual({
      cancelled: {
        ticks: ['lab.har', 'clinic.har'],
        answer: { onePerson: ['lab', 'clinic'], isEdited: false, isConfirmed: true },
      },
      confirmed: ['pharmacy.har', 'lab.har', 'clinic.har'],
    })
  })

  it('opens at the plan’s answer and its edit, and starts over when the files are read again', async () => {
    // Arrange
    const first = renderCard(planOfFour())
    await userEvent.click(box('pharmacy.har'))
    typeJson(withBirthDate(json().value, '1990-01-03'))
    await userEvent.click(answerButton() ?? card())
    const answered = first.planNow()
    cleanup()

    // Act
    const { readAgain } = renderCard(answered)
    const opened = { ticks: tickedFiles(), birthDate: combinedFields()['Birth date'] }
    readAgain()

    // Assert
    expect({
      opened,
      readAgain: { ticks: tickedFiles(), button: answerButton()?.textContent },
    }).toEqual({
      opened: {
        ticks: ['pharmacy.har', 'lab.har', 'clinic.har'],
        birthDate: '1990-01-03 · edited',
      },
      readAgain: { ticks: ['lab.har', 'clinic.har'], button: 'Combine these 2 records' },
    })
  })

  it('says that what was typed is lost when the files are read again before it is in the plan, and not when nothing was', () => {
    // Arrange
    const { readAgain } = renderCard(planOfFour())
    const isSaid = (): boolean => within(card()).queryByText(TYPED_JSON_LOST_LINE) !== null

    // Act
    readAgain()
    const nothingTyped = isSaid()
    typeJson('{')
    readAgain()
    const typedLost = isSaid()
    typeJson(`${json().value} `)

    // Assert
    expect([nothingTyped, typedLost, isSaid()]).toEqual([false, true, false])
  })

  it('does not say that what was typed is lost on a card a read again gives a question about other records', () => {
    // Arrange
    const { readAgain } = renderCard(planOfFour())
    const isSaid = (): boolean => within(card()).queryByText(TYPED_JSON_LOST_LINE) !== null
    typeJson('{')
    readAgain()
    const sameRecords = isSaid()
    typeJson('{')

    // Act
    readAgain([tyraOf('scan.har'), tyraOf('referral.har')])

    // Assert
    expect({ sameRecords, otherRecords: isSaid(), ticks: tickedFiles() }).toEqual({
      sameRecords: true,
      otherRecords: false,
      ticks: ['scan.har', 'referral.har'],
    })
  })

  it('disables every control while the write is in flight', () => {
    renderCard(planOfFour(), { writeInFlight: true })

    expect(
      [box('lab.har'), json(), answerButton()].map((control) => control?.matches(':disabled'))
    ).toEqual([true, true, true])
  })
})
