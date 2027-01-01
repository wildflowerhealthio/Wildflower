// oxlint-disable import/max-dependencies -- the dialog over plans built with importer-core's builders, worded by the page's wording, with the evidence fhir-r4 finds
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { EvidenceOfDifferentEntities } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import {
  ImportPlan,
  RecordChoice,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import type * as Review from '@wildflowerhealthio/importer-core/review'
import {
  combineIncomingRecords as combineIncomingRecordsInPlan,
  synthesizedCombinationOf,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Either, Option, Schema } from 'effect'
import { createRef, type JSX, useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../native-dialog.test-helpers.ts'
import type { ImportActions } from '../../use-import-machine.ts'
import {
  importActionsOf,
  PlanContexts,
  renderInPlanContexts,
} from '../plan-contexts.test-helpers.tsx'
import {
  entryIn,
  incomingRecordOf,
  needingDecision,
  planOfEntries,
  planWithRecordsCombined,
  probableMatch,
  reviewedPlanOf,
  STORED_TYRA,
  storedOf,
  tyraFrom,
  tyraMatchedByIdentifier,
  tyraWire,
} from '../plan.test-helpers.ts'
import {
  BACK_LABEL,
  CANCEL_LABEL,
  CANNOT_BE_COMBINED_LINE,
  CHECK_COMBINED_RECORD_LABEL,
  CLOSE_AND_LOSE_LABEL,
  differentEntitiesWarning,
  disagreementLine,
  editRemovedByLaterChoiceLine,
  KEPT_RECORD_TAG,
  IDENTIFIERS_CHANGED_MESSAGE,
  JSON_UNREADABLE_LINE,
  LOSE_TYPED_JSON_QUESTION,
  LOSE_TYPED_COMBINED_JSON_LINE,
  madeFromLine,
  COMBINE_EXPLANATION,
  COMBINE_RECORDS_LABEL,
  COMBINE_RECORDS_TITLE,
  COMBINED_RECORD_JSON_LABEL,
  NOT_USED_HEADING,
  notCombinedLine,
  SHOW_JSON_LABEL,
  combineRecordsLabel,
  combinationReplacesEditsLine,
  COMBINED_RECORD_HEADING,
  TICK_CHANGE_REPLACES_TYPED_LINE,
  TICK_TWO_OR_MORE_LABEL,
  tickRecordsHeading,
  whereCombinedRecordGoesLine,
  WhereKeptRecordGoes,
} from '../wording/plan-text.ts'
import { CombineRecordsButton } from './combine-records-button.tsx'
import { CombineRecordsDialog, type CombineRecordsDialogProps } from './combine-records-dialog.tsx'

vi.mock('@wildflowerhealthio/importer-core/review', async (importOriginal) => {
  const actual = await importOriginal<typeof Review>()
  return { ...actual, synthesizedCombinationOf: vi.fn(actual.synthesizedCombinationOf) }
})

const identifiedBy = (value: string): object => ({
  identifier: [{ system: `https://${value}.example/id`, value }],
})

/** Tyra as three files bring her: each states a field the others lack, and the first two disagree on her gender. */
const fromA = tyraFrom('a.har', { ...identifiedBy('a-1'), gender: 'female' })
const fromB = tyraFrom('b.har', {
  ...identifiedBy('b-2'),
  gender: 'other',
  telecom: [{ system: 'phone', value: '555-0100' }],
})
const fromC = tyraFrom('c.har', { ...identifiedBy('c-3'), maritalStatus: { text: 'Married' } })

const A = 'Tyra Banks from a.har'
const B = 'Tyra Banks from b.har'
const C = 'Tyra Banks from c.har'

type CombineIncomingRecords = CombineRecordsDialogProps['combineIncomingRecords']

/** The dialog over the Patients of `plan`, the three Tyras unless given, with what it calls. */
const renderDialog = (
  plan: ImportPlan.Type = planOfEntries([fromA, fromB, fromC])
): {
  readonly combineIncomingRecords: ReturnType<typeof vi.fn<CombineIncomingRecords>>
  readonly onClosed: ReturnType<typeof vi.fn<() => void>>
} => {
  const combineIncomingRecords = vi.fn<CombineIncomingRecords>()
  const onClosed = vi.fn<() => void>()
  render(
    <CombineRecordsDialog
      review={reviewedPlanOf(plan)}
      resourceType="Patient"
      initiallyTickedKeys={[]}
      combineIncomingRecords={combineIncomingRecords}
      onClosed={onClosed}
    />
  )
  return { combineIncomingRecords, onClosed }
}

const dialog = (): HTMLElement => screen.getByRole('dialog', { name: COMBINE_RECORDS_TITLE })

/** Tick the records named, in that order, and go on to the combined record. */
const tickAndCheck = async (names: readonly string[]): Promise<void> => {
  for (const name of names) {
    // oxlint-disable-next-line no-await-in-loop -- one click after another, as a reviewer ticks
    await userEvent.click(screen.getByRole('checkbox', { name }))
  }
  await userEvent.click(screen.getByRole('button', { name: CHECK_COMBINED_RECORD_LABEL }))
}

/** The disclosure that holds the combined record's JSON. */
const jsonDisclosure = (): HTMLDetailsElement => {
  const disclosure = within(dialog()).getByText(SHOW_JSON_LABEL).closest('details')
  if (disclosure === null) throw new Error('Show the JSON is no disclosure')
  return disclosure
}

/** Open the disclosure of the combined record's JSON, as a reviewer does, unless it is open. */
const showJson = async (): Promise<void> => {
  if (!jsonDisclosure().open) await userEvent.click(within(dialog()).getByText(SHOW_JSON_LABEL))
}

/** The combined record's JSON field. */
const combinedJson = (): HTMLTextAreaElement =>
  screen.getByLabelText<HTMLTextAreaElement>(COMBINED_RECORD_JSON_LABEL)

/** Open the JSON and replace it with `json`. */
const typeCombinedJson = async (json: string): Promise<void> => {
  await showJson()
  await userEvent.clear(combinedJson())
  await userEvent.click(combinedJson())
  await userEvent.paste(json)
}

/** What the combination's edit says of the fields the three Tyras differ on; `None` for a combination with no edit. */
const fieldsOfEdit = (edit: Option.Option<FhirResource>): Option.Option<unknown> =>
  Option.map(edit, (resource) => {
    const { gender, telecom, maritalStatus, identifier } = Schema.decodeUnknownSync(
      Schema.Struct({
        gender: Schema.NullishOr(Schema.String),
        telecom: Schema.Array(Schema.Struct({ value: Schema.String })),
        maritalStatus: Schema.NullishOr(Schema.Struct({ text: Schema.String })),
        identifier: Schema.Array(Schema.Struct({ value: Schema.String })),
      })
    )(Schema.encodeSync(FhirResourceSchema)(resource))
    return { gender, telecom, maritalStatus, identifier }
  })

/** The combined record's summary, a line each, as its label and its value. */
const summaryLines = (): readonly (readonly (string | null)[])[] =>
  within(dialog())
    .getAllByRole('term')
    .map((term) => [term.textContent, term.nextElementSibling?.textContent ?? null])

/**
 * Press Escape on `dialog` as a browser does: a cancelable `cancel` event,
 * then the close unless it was refused.
 */
const pressEscape = (element: HTMLElement): void => {
  act(() => {
    if (
      fireEvent(element, new Event('cancel', { cancelable: true })) &&
      element instanceof HTMLDialogElement
    )
      element.close()
  })
}

/** The confirm asked before closing over typed JSON, if open. */
const loseTypedConfirm = (): HTMLElement | null =>
  screen.queryByRole('dialog', { name: LOSE_TYPED_JSON_QUESTION })

stubNativeDialogPerTest()

afterEach(cleanup)

describe('CombineRecordsDialog', () => {
  it('lists every imported record of the type with its file and where it goes now, the first with focus, and goes on only once two are ticked', async () => {
    renderDialog()
    const goOn = (): object => {
      const button = within(dialog()).getAllByRole<HTMLButtonElement>('button').at(-1)
      return { label: button?.textContent, disabled: button?.disabled }
    }
    const atFirst = {
      heading: screen.getByRole('group', { name: tickRecordsHeading('Patient') }) !== null,
      explanation: screen.queryByText(COMBINE_EXPLANATION) !== null,
      records: within(dialog())
        .getAllByRole('checkbox')
        .map((checkbox) => checkbox.closest('label')?.textContent),
      focused: document.activeElement?.getAttribute('aria-label'),
      goOn: goOn(),
    }

    await userEvent.click(screen.getByRole('checkbox', { name: B }))
    const oneTicked = goOn()
    await userEvent.click(screen.getByRole('checkbox', { name: C }))

    expect({ atFirst, oneTicked, twoTicked: goOn() }).toEqual({
      atFirst: {
        heading: true,
        explanation: true,
        records: [
          'Tyra Banks1990-01-02 · femaleImported · a.harSaved as new',
          'Tyra Banks1990-01-02 · otherImported · b.harSaved as new',
          'Tyra Banks1990-01-02Imported · c.harSaved as new',
        ],
        focused: A,
        goOn: { label: TICK_TWO_OR_MORE_LABEL, disabled: true },
      },
      oneTicked: { label: TICK_TWO_OR_MORE_LABEL, disabled: true },
      twoTicked: { label: CHECK_COMBINED_RECORD_LABEL, disabled: false },
    })
  })

  it('lists a record that matches a server record by identifier, which cannot be ticked, with why, and a kept record once with the files of the records combined into it', () => {
    const onServer = tyraMatchedByIdentifier('d.har', storedOf({ ...tyraWire(), id: 's-1' }))
    const plan = planWithRecordsCombined(planOfEntries([fromA, fromB, fromC, onServer]), {
      merged: fromB,
      kept: fromA,
    })

    renderDialog(plan)

    expect(
      within(dialog())
        .getAllByRole<HTMLInputElement>('checkbox')
        .map((checkbox) => [checkbox.closest('label')?.textContent, checkbox.disabled])
    ).toEqual([
      [
        'Tyra Banks1990-01-02 · femaleImported · a.har and b.harSaved as new · 1 record combined into it',
        false,
      ],
      ['Tyra Banks1990-01-02Imported · c.harSaved as new', false],
      [
        `Tyra Banks1990-01-02Imported · d.harGoes into the existing record Tyra Banks${CANNOT_BE_COMBINED_LINE}`,
        true,
      ],
    ])
  })

  it('tags the record the others are combined into Kept once two are ticked, whatever order they were ticked in, and no record before', async () => {
    renderDialog()
    const keptRecords = (): readonly (string | null)[] =>
      within(dialog())
        .getAllByText(KEPT_RECORD_TAG)
        .map(
          (tag) => tag.closest('label')?.querySelector('input')?.getAttribute('aria-label') ?? null
        )

    await userEvent.click(screen.getByRole('checkbox', { name: C }))
    const withOneTicked = within(dialog()).queryByText(KEPT_RECORD_TAG) !== null
    await userEvent.click(screen.getByRole('checkbox', { name: B }))

    expect({ withOneTicked, withTwoTicked: keptRecords() }).toEqual({
      withOneTicked: false,
      withTwoTicked: [B],
    })
  })

  it('announces with a checkbox what tells its person apart, that it is kept, and why it cannot be ticked', async () => {
    const onServer = tyraMatchedByIdentifier('d.har', storedOf({ ...tyraWire(), id: 's-1' }))
    renderDialog(planOfEntries([fromA, fromB, onServer]))
    const describedBy = (name: string): readonly (string | null)[] =>
      (screen.getByRole('checkbox', { name }).getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((domId) => document.getElementById(domId)?.textContent ?? null)

    await userEvent.click(screen.getByRole('checkbox', { name: B }))
    await userEvent.click(screen.getByRole('checkbox', { name: A }))

    expect([describedBy(A), describedBy(B), describedBy('Tyra Banks from d.har')]).toEqual([
      ['1990-01-02 · female', KEPT_RECORD_TAG],
      ['1990-01-02 · other'],
      ['1990-01-02', CANNOT_BE_COMBINED_LINE],
    ])
  })

  it('shows one record made from the three ticked, whatever order they were ticked in: the first in the import with each field the others add, beside each of them read only', async () => {
    renderDialog()

    await tickAndCheck([C, B, A])
    const focused = document.activeElement?.textContent
    await showJson()

    const sources = [...jsonDisclosure().querySelectorAll('details')].map((source) => ({
      name: source.querySelector('summary')?.textContent,
      readOnly: source.querySelector('textarea')?.readOnly,
      open: source.open,
    }))
    expect({
      line:
        screen.queryByText(
          whereCombinedRecordGoesLine({
            keptRecord: A,
            whereItGoes: WhereKeptRecordGoes.SavedAsNew(),
          })
        ) !== null,
      focused,
      seeded: JSON.parse(combinedJson().value) as unknown,
      sources,
    }).toEqual({
      line: true,
      focused: COMBINED_RECORD_HEADING,
      seeded: {
        resourceType: 'Patient',
        ...tyraWire(),
        identifier: ['a-1', 'b-2', 'c-3'].map((value) => ({
          system: `https://${value}.example/id`,
          value,
        })),
        gender: 'female',
        telecom: [{ system: 'phone', value: '555-0100' }],
        maritalStatus: { text: 'Married' },
      },
      sources: [
        { name: A, readOnly: true, open: false },
        { name: B, readOnly: true, open: true },
        { name: C, readOnly: true, open: false },
      ],
    })
  })

  it('combines the others into the first in the import with the combined record as its edit, and closes', async () => {
    const { combineIncomingRecords, onClosed } = renderDialog()

    await tickAndCheck([B, C, A])
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect({
      combinations: combineIncomingRecords.mock.calls.map(
        ([{ terminal, otherConstituents, editOfTerminal }]) => ({
          terminal,
          otherConstituents,
          edit: fieldsOfEdit(editOfTerminal),
        })
      ),
      closed: onClosed.mock.calls.length,
    }).toEqual({
      combinations: [
        {
          terminal: RecordKeyed.keyOf(fromA),
          otherConstituents: [RecordKeyed.keyOf(fromB), RecordKeyed.keyOf(fromC)],
          edit: Option.some({
            gender: 'female',
            telecom: [{ value: '555-0100' }],
            maritalStatus: { text: 'Married' },
            identifier: [{ value: 'a-1' }],
          }),
        },
      ],
      closed: 1,
    })
  })

  it('makes the combination with the JSON as the reviewer changed it', async () => {
    const { combineIncomingRecords } = renderDialog()

    await tickAndCheck([A, B])
    await showJson()
    await typeCombinedJson(combinedJson().value.replace('"female"', '"other"'))
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect(
      combineIncomingRecords.mock.calls.map(([{ editOfTerminal }]) => fieldsOfEdit(editOfTerminal))
    ).toEqual([
      Option.some({
        gender: 'other',
        telecom: [{ value: '555-0100' }],
        maritalStatus: undefined,
        identifier: [{ value: 'a-1' }],
      }),
    ])
  })

  it('makes no edit when the combined record is the kept record as it stands', async () => {
    const plain = [tyraFrom('x.har'), tyraFrom('y.har')]
    const { combineIncomingRecords } = renderDialog(planOfEntries(plain))

    await tickAndCheck(['Tyra Banks from x.har', 'Tyra Banks from y.har'])
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect(combineIncomingRecords.mock.calls.map(([{ editOfTerminal }]) => editOfTerminal)).toEqual(
      [Option.none()]
    )
  })

  it('refuses an edit that changes the identifiers, above the actions, and stays open with nothing combined', async () => {
    const { combineIncomingRecords, onClosed } = renderDialog()

    await tickAndCheck([A, B])
    await showJson()
    await typeCombinedJson(combinedJson().value.replace('a-1', 'a-9'))
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    const refusal = within(dialog()).getByRole('alert')
    const combineButton = screen.getByRole('button', { name: COMBINE_RECORDS_LABEL })
    expect({
      refusalSaysWhy: refusal.textContent.includes(IDENTIFIERS_CHANGED_MESSAGE),
      refusalIsAboveActions:
        (refusal.compareDocumentPosition(combineButton) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      combinations: combineIncomingRecords.mock.calls.length,
      closed: onClosed.mock.calls.length,
    }).toEqual({ refusalSaysWhy: true, refusalIsAboveActions: true, combinations: 0, closed: 0 })
  })

  it('goes back to the list with the ticks as they were, keeps what was typed while they stay, makes the combined record anew for another selection, and changes nothing on Cancel', async () => {
    const { combineIncomingRecords, onClosed } = renderDialog()

    await tickAndCheck([A, B])
    await typeCombinedJson('{}')
    await userEvent.click(screen.getByRole('button', { name: BACK_LABEL }))
    const tickedOnceBack = within(dialog())
      .getAllByRole<HTMLInputElement>('checkbox')
      .map((checkbox) => checkbox.checked)
    await tickAndCheck([])
    const typedKept = combinedJson().value
    const hasFocusAgain = document.activeElement?.textContent === COMBINED_RECORD_HEADING
    await userEvent.click(screen.getByRole('button', { name: BACK_LABEL }))
    await tickAndCheck([C])
    await showJson()
    const seededAgain = JSON.parse(combinedJson().value) as unknown
    await userEvent.click(screen.getByRole('button', { name: CANCEL_LABEL }))

    expect(seededAgain).toMatchObject({ gender: 'female', maritalStatus: { text: 'Married' } })
    expect({
      tickedOnceBack,
      typedKept,
      hasFocusAgain,
      combinations: combineIncomingRecords.mock.calls.length,
      closed: onClosed.mock.calls.length,
    }).toEqual({
      tickedOnceBack: [true, true, false],
      typedKept: '{}',
      hasFocusAgain: true,
      combinations: 0,
      closed: 1,
    })
  })

  it('clears the edit the kept record had when the reviewer puts the JSON back to what it writes without one', async () => {
    const [x, y] = [tyraFrom('x.har'), tyraFrom('y.har')]
    const edited = ImportPlan.setEdit(
      planOfEntries([x, y]),
      RecordKeyed.keyOf(x),
      Option.some(Schema.decodeUnknownSync(FhirResourceSchema)(tyraWire({ gender: 'other' })))
    )
    const { combineIncomingRecords } = renderDialog(edited)

    await tickAndCheck(['Tyra Banks from x.har', 'Tyra Banks from y.har'])
    await showJson()
    const seededFromEdit = combinedJson().value.includes('"other"')
    const saysEditsReplaced = screen.queryByText(combinationReplacesEditsLine(1)) !== null
    await showJson()
    await typeCombinedJson(combinedJson().value.replace(/\s*"gender": "other",?/, ''))
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect({
      seededFromEdit,
      saysEditsReplaced,
      edits: combineIncomingRecords.mock.calls.map(([{ editOfTerminal }]) => editOfTerminal),
    }).toEqual({
      seededFromEdit: true,
      saysEditsReplaced: true,
      edits: [Option.none()],
    })
    // And the plan the combination gives holds no edit of the kept record
    const [combination] = Option.getOrThrow(Arr.head(combineIncomingRecords.mock.calls))
    const combinedPlan = Either.getOrThrow(combineIncomingRecordsInPlan(edited, combination))
    expect(RecordReviewed.isEdited(entryIn(combinedPlan, x))).toBe(false)
  })

  it('says, above the actions, that the records could not be combined when they make no record together, the JSON the kept record’s alone', async () => {
    vi.mocked(synthesizedCombinationOf).mockImplementationOnce((plan, recordsToCombine) =>
      Either.map(
        combineIncomingRecordsInPlan(plan, { ...recordsToCombine, editOfTerminal: Option.none() }),
        () => ({
          withoutEdit: RecordReviewed.reviewedResourceOf(fromA),
          synthesized: RecordReviewed.reviewedResourceOf(fromA),
          isCombined: false,
          valuesSetAside: [],
          identifiersAddedByOtherConstituents: [],
        })
      )
    )
    renderDialog()

    await tickAndCheck([A, B])
    await showJson()

    const said = within(dialog()).getByText(
      notCombinedLine({ keptRecord: A, whereItGoes: WhereKeptRecordGoes.SavedAsNew() })
    )
    const combineButton = screen.getByRole('button', { name: COMBINE_RECORDS_LABEL })
    expect({
      isAboveActions:
        (said.compareDocumentPosition(combineButton) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      saysMadeFromOthers:
        screen.queryByText(
          madeFromLine({ keptRecord: A, whereItGoes: WhereKeptRecordGoes.SavedAsNew() })
        ) !== null,
      jsonHasOthersPhone: combinedJson().value.includes('555-0100'),
    }).toEqual({ isAboveActions: true, saysMadeFromOthers: false, jsonHasOthersPhone: false })
  })

  it('says, wherever the kept record goes, that changing where it goes later removes the JSON as its edit, which a server record chosen for it then does', async () => {
    // Arrange — u.har's Tyra may be the server's, so the reviewer is asked; b.har's is saved as new
    const undecided = needingDecision(
      incomingRecordOf(tyraWire(identifiedBy('u-1')), 'Tyra Banks', 'u.har'),
      [probableMatch(STORED_TYRA)]
    )
    const plan = planOfEntries([undecided, fromB])
    const notAdded = ImportPlan.choose(plan, [RecordKeyed.keyOf(undecided)], RecordChoice.DontAdd())
    const savedAsNew = ImportPlan.choose(
      plan,
      [RecordKeyed.keyOf(undecided)],
      RecordChoice.SaveAsNewRecord()
    )
    const saidFor: boolean[] = []
    for (const asChosen of [notAdded, savedAsNew]) {
      renderDialog(asChosen)
      // oxlint-disable-next-line no-await-in-loop -- one dialog after another
      await tickAndCheck(['Tyra Banks from u.har', B])
      saidFor.push(
        screen.queryByText(
          editRemovedByLaterChoiceLine({
            keptRecord: 'Tyra Banks from u.har',
            whereItGoes: WhereKeptRecordGoes.NotAdded(),
          })
        ) !== null
      )
      cleanup()
    }
    const { combineIncomingRecords } = renderDialog(plan)

    // Act — combined while undecided, then the server record chosen for the kept record
    await tickAndCheck(['Tyra Banks from u.har', B])
    const combineButton = screen.getByRole('button', { name: COMBINE_RECORDS_LABEL })
    await userEvent.click(combineButton)
    const [combination] = Option.getOrThrow(Arr.head(combineIncomingRecords.mock.calls))
    const combined = Either.getOrThrow(combineIncomingRecordsInPlan(plan, combination))
    const intoServerRecord = ImportPlan.choose(
      combined,
      [RecordKeyed.keyOf(undecided)],
      RecordChoice.mergeTakingNoField(STORED_TYRA)
    )

    // Assert
    expect({
      saidFor,
      editedOnceMerged: RecordReviewed.isEdited(entryIn(combined, undecided)),
      editedOnceIntoServerRecord: RecordReviewed.isEdited(entryIn(intoServerRecord, undecided)),
    }).toEqual({
      saidFor: [true, true],
      editedOnceMerged: true,
      editedOnceIntoServerRecord: false,
    })
  })

  it('makes the combined record once for a selection, however much is typed', async () => {
    renderDialog()
    const madeBefore = vi.mocked(synthesizedCombinationOf).mock.calls.length

    await tickAndCheck([A, B, C])
    const madeAtStepTwo = vi.mocked(synthesizedCombinationOf).mock.calls.length - madeBefore
    await showJson()
    await userEvent.type(combinedJson(), '   ')

    expect({
      madeAtStepTwo,
      madeSince: vi.mocked(synthesizedCombinationOf).mock.calls.length - madeBefore - madeAtStepTwo,
    }).toEqual({ madeAtStepTwo: 1, madeSince: 0 })
  })

  it('says the combined record’s JSON replaces the edits of the ticked records, whose edits it was made from', async () => {
    const editOfB = Schema.decodeUnknownSync(FhirResourceSchema)(
      tyraWire({ ...identifiedBy('b-2'), birthDate: '1990-01-02', communication: [] })
    )
    const plan = ImportPlan.setEdit(
      planOfEntries([fromA, fromB]),
      RecordKeyed.keyOf(fromB),
      Option.some(editOfB)
    )
    renderDialog(plan)

    await tickAndCheck([A, B])
    await showJson()

    expect({
      says: screen.queryByText(combinationReplacesEditsLine(1)) !== null,
      // The edit of b.har's Tyra took her phone number away, so the combined record has none.
      seededHasPhone: combinedJson().value.includes('555-0100'),
    }).toEqual({ says: true, seededHasPhone: false })
  })

  it('warns over the actions, then over the JSON, when ticked records have different birth dates, and combines all the same', async () => {
    const bornLater = tyraFrom('l.har', { birthDate: '1995-07-08' })
    const bornLaterStill = tyraFrom('m.har', { birthDate: '1999-11-12' })
    const { combineIncomingRecords } = renderDialog(
      planOfEntries([fromA, fromB, bornLater, bornLaterStill])
    )
    const born = EvidenceOfDifferentEntities.BirthDatesAtOdds()
    const [l, m] = ['Tyra Banks from l.har', 'Tyra Banks from m.har']
    const warning = differentEntitiesWarning([
      { record: A, other: l, evidence: born },
      { record: A, other: m, evidence: born },
      { record: B, other: l, evidence: born },
      { record: B, other: m, evidence: born },
      { record: l, other: m, evidence: born },
    ])
    const isWarnedAboveActions = (action: string): boolean => {
      const said = within(dialog()).queryByText(warning)
      return (
        said !== null &&
        (said.compareDocumentPosition(screen.getByRole('button', { name: action })) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
          0
      )
    }

    await userEvent.click(screen.getByRole('checkbox', { name: A }))
    await userEvent.click(screen.getByRole('checkbox', { name: B }))
    const warnedForSameBirthDate = within(dialog()).queryByText(/different birth date/u) !== null
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tyra Banks from l.har' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tyra Banks from m.har' }))
    const warnedOnList = isWarnedAboveActions(CHECK_COMBINED_RECORD_LABEL)
    await userEvent.click(screen.getByRole('button', { name: CHECK_COMBINED_RECORD_LABEL }))
    const said = within(dialog())
      .getAllByText(warning)
      .find((element) => element.closest('[hidden]') === null)
    const warnedOverJson =
      said !== undefined &&
      (said.compareDocumentPosition(combinedJson()) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect({
      warnedForSameBirthDate,
      warnedOnList,
      warnedOverJson,
      combined: combineIncomingRecords.mock.calls.map(
        ([{ otherConstituents }]) => otherConstituents.length
      ),
    }).toEqual({
      warnedForSameBirthDate: false,
      warnedOnList: true,
      warnedOverJson: true,
      combined: [3],
    })
  })

  it('warns when two ticked records have different birth dates though the kept record states none', async () => {
    const noBirthDate = tyraFrom('g.har', { birthDate: undefined })
    renderDialog(
      planOfEntries([
        noBirthDate,
        tyraFrom('h.har', { birthDate: '1990-01-02' }),
        tyraFrom('i.har', { birthDate: '1985-06-07' }),
      ])
    )

    await userEvent.click(screen.getByRole('checkbox', { name: 'Tyra Banks from g.har' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tyra Banks from h.har' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tyra Banks from i.har' }))

    expect(
      within(dialog()).queryByText(
        differentEntitiesWarning([
          {
            record: 'Tyra Banks from h.har',
            other: 'Tyra Banks from i.har',
            evidence: EvidenceOfDifferentEntities.BirthDatesAtOdds(),
          },
        ])
      ) !== null
    ).toBe(true)
  })

  it('closes at once while the JSON is as made, and asks first once something is typed, by Cancel, Escape, its ×, a click outside and an Escape the browser will not let be refused', async () => {
    const { onClosed } = renderDialog()
    await tickAndCheck([A, B])
    pressEscape(dialog())
    const closedUntyped = onClosed.mock.calls.length
    cleanup()
    const typed = renderDialog()
    await tickAndCheck([A, B])
    await showJson()
    await typeCombinedJson(combinedJson().value.replace('"female"', '"other"'))
    const typedJson = combinedJson().value
    const askedBy: Record<string, boolean> = {}
    const ways: Record<string, () => Promise<void>> = {
      cancel: () => userEvent.click(screen.getByRole('button', { name: CANCEL_LABEL })),
      escape: async () => {
        pressEscape(dialog())
      },
      close: () => userEvent.click(within(dialog()).getByRole('button', { name: 'Close' })),
      outside: async () => {
        fireEvent.click(dialog(), { target: dialog() })
      },
      // What Chromium does on Escape with no click or keystroke since the last refusal.
      unrefusable: async () => {
        const element = dialog()
        act(() => {
          fireEvent(element, new Event('cancel', { cancelable: false }))
          if (element instanceof HTMLDialogElement) element.close()
        })
      },
    }
    for (const [way, close] of Object.entries(ways)) {
      // oxlint-disable-next-line no-await-in-loop -- one way to close after another, each answered
      await close()
      askedBy[way] = loseTypedConfirm() !== null
      // oxlint-disable-next-line no-await-in-loop -- the reviewer goes back to the JSON
      await userEvent.click(
        within(loseTypedConfirm() ?? document.body).getByRole('button', { name: 'Cancel' })
      )
    }
    const keptAfterGoingBack = {
      json: combinedJson().value === typedJson,
      closed: typed.onClosed.mock.calls.length,
      open: dialog().hasAttribute('open'),
    }
    await userEvent.click(screen.getByRole('button', { name: CANCEL_LABEL }))
    const line = within(loseTypedConfirm() ?? document.body).getByText(
      LOSE_TYPED_COMBINED_JSON_LINE
    )
    await userEvent.click(screen.getByRole('button', { name: CLOSE_AND_LOSE_LABEL }))

    expect({
      closedUntyped,
      askedBy,
      keptAfterGoingBack,
      line: line.textContent,
      closed: typed.onClosed.mock.calls.length,
      combinations: typed.combineIncomingRecords.mock.calls.length,
    }).toEqual({
      closedUntyped: 1,
      askedBy: { cancel: true, escape: true, close: true, outside: true, unrefusable: true },
      keptAfterGoingBack: { json: true, closed: 0, open: true },
      line: LOSE_TYPED_COMBINED_JSON_LINE,
      closed: 1,
      combinations: 0,
    })
  })

  it('says over the list’s actions, once the JSON holds what was typed, that a tick change replaces it, and no longer once a tick has changed', async () => {
    renderDialog()
    const says = (): boolean =>
      within(dialog()).queryByText(TICK_CHANGE_REPLACES_TYPED_LINE) !== null

    await tickAndCheck([A, B])
    await userEvent.click(screen.getByRole('button', { name: BACK_LABEL }))
    const beforeTyping = says()
    await tickAndCheck([])
    await typeCombinedJson('{}')
    await userEvent.click(screen.getByRole('button', { name: BACK_LABEL }))
    const onceTyped = says()
    await userEvent.click(screen.getByRole('checkbox', { name: C }))
    const onceTickChanged = says()

    expect({ beforeTyping, onceTyped, onceTickChanged }).toEqual({
      beforeTyping: false,
      onceTyped: true,
      onceTickChanged: false,
    })
  })

  it('lists, between the summary and the JSON, the values the JSON does not use, naming each record', async () => {
    renderDialog()

    await tickAndCheck([A, B])

    const list = screen.getByRole('region', { name: NOT_USED_HEADING })
    expect({
      lines: within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
      overJson:
        (list.compareDocumentPosition(combinedJson()) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    }).toEqual({
      lines: [`gender: female is used; other from ${B} is not.`],
      overJson: true,
    })
  })

  it('opens with the combined person in plain words, each value with the files that state it, and the JSON closed', async () => {
    renderDialog()

    await tickAndCheck([A, B, C])

    expect({
      summary: summaryLines(),
      notUsed: within(screen.getByRole('region', { name: NOT_USED_HEADING }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
      jsonShown: jsonDisclosure().open,
    }).toEqual({
      summary: [
        ['Name', 'Tyra Banks\u00A0· from a.har, b.har, and c.har'],
        ['Birth date', '1990-01-02\u00A0· from a.har, b.har, and c.har'],
        ['Gender', 'female\u00A0· from a.har'],
        ['Identifiers', '3\u00A0· from a.har, b.har, and c.har'],
        ['Other fields', 'maritalStatus and telecom'],
      ],
      notUsed: [`gender: female is used; other from ${B} is not.`],
      jsonShown: false,
    })
  })

  it('names, for a ticked record with records combined into it, their files with its own', async () => {
    renderDialog(
      planWithRecordsCombined(planOfEntries([fromA, fromB, fromC]), { merged: fromB, kept: fromA })
    )

    await tickAndCheck([A, C])

    expect(summaryLines().filter(([label]) => label === 'Identifiers')).toEqual([
      ['Identifiers', '3\u00A0· from a.har, b.har, and c.har'],
    ])
  })

  it('names the file of the fullest name, says the names it covers are not used, and which stands where records disagree', async () => {
    const fuller = tyraFrom('clinic.har', {
      ...identifiedBy('c-1'),
      name: [{ family: 'Banks', given: ['Tyra', 'Jane'] }],
    })
    const capitals = tyraFrom('lab.har', {
      ...identifiedBy('l-1'),
      name: [{ family: 'BANKS', given: ['TYRA'] }],
    })
    renderDialog(planOfEntries([fuller, capitals, fromB]))

    await tickAndCheck(['Tyra Jane Banks from clinic.har', 'TYRA BANKS from lab.har', B])

    const combineButton = screen.getByRole('button', { name: COMBINE_RECORDS_LABEL })
    const disagreement = within(dialog()).getByText(
      disagreementLine({
        keptRecord: 'Tyra Jane Banks from clinic.har',
        whereItGoes: WhereKeptRecordGoes.SavedAsNew(),
        isAnyNameCovered: true,
      })
    )
    expect({
      name: summaryLines()[0],
      disagreementAboveActions:
        (disagreement.compareDocumentPosition(combineButton) & Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
    }).toEqual({
      name: ['Name', 'Tyra Jane Banks\u00A0· from clinic.har'],
      disagreementAboveActions: true,
    })
  })

  it('opens its JSON, closed at first, with its summary, and shows an edit of it in the summary as the reviewer’s', async () => {
    renderDialog()
    await tickAndCheck([A, B])
    const shownAtFirst = jsonDisclosure().open

    await userEvent.click(within(dialog()).getByText(SHOW_JSON_LABEL))
    const shownOnClick = jsonDisclosure().open
    await typeCombinedJson(combinedJson().value.replace('"female"', '"unknown"'))

    expect({ shownAtFirst, shownOnClick, gender: summaryLines()[2] }).toEqual({
      shownAtFirst: false,
      shownOnClick: true,
      gender: ['Gender', 'unknown\u00A0· your edit'],
    })
  })

  it('says above the actions, in place of the summary, when the JSON cannot be read', async () => {
    renderDialog()
    await tickAndCheck([A, B])

    await typeCombinedJson('{ "resourceType": ')

    const said = within(dialog()).getByText(JSON_UNREADABLE_LINE)
    expect({
      summary: within(dialog()).queryAllByRole('term').length,
      aboveActions:
        (said.compareDocumentPosition(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL })) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
    }).toEqual({ summary: 0, aboveActions: true })
  })

  it('heads each step with a heading under the dialog’s title, which names the step', async () => {
    renderDialog()
    const headingsOf = (): readonly unknown[] =>
      within(dialog())
        .getAllByRole('heading')
        .filter((heading) => heading.closest('[hidden]') === null)
        .map((heading) => [heading.tagName, heading.textContent])

    const onList = {
      headings: headingsOf(),
      step: screen.getByRole('region', { name: tickRecordsHeading('Patient') }) !== null,
    }
    await tickAndCheck([A, B])

    expect({
      onList,
      onJson: {
        headings: headingsOf(),
        step: screen.getByRole('region', { name: COMBINED_RECORD_HEADING }) !== null,
      },
    }).toEqual({
      onList: {
        headings: [
          ['H2', COMBINE_RECORDS_TITLE],
          ['H3', tickRecordsHeading('Patient')],
        ],
        step: true,
      },
      onJson: {
        headings: [
          ['H2', COMBINE_RECORDS_TITLE],
          ['H3', COMBINED_RECORD_HEADING],
          ['H4', NOT_USED_HEADING],
        ],
        step: true,
      },
    })
  })
})

describe('CombineRecordsButton', () => {
  /** The button over the Patients of `plan`, under the page's contexts, with the action it calls. */
  const renderButton = (
    plan: ImportPlan.Type
  ): ReturnType<typeof vi.fn<ImportActions['combineIncomingRecords']>> => {
    const combineIncomingRecords = vi.fn<ImportActions['combineIncomingRecords']>(() =>
      Promise.resolve('Changed')
    )
    renderInPlanContexts(
      <CombineRecordsButton
        review={reviewedPlanOf(plan)}
        resourceType="Patient"
        fallbackFocus={createRef()}
      />,
      { actions: { combineIncomingRecords } }
    )
    return combineIncomingRecords
  }

  it('is offered only while two or more records of the type can be combined', () => {
    const offered = [
      planOfEntries([fromA, fromB]),
      planOfEntries([fromA]),
      planWithRecordsCombined(planOfEntries([fromA, fromB]), { merged: fromB, kept: fromA }),
      planOfEntries([
        fromA,
        tyraMatchedByIdentifier('d.har', storedOf({ ...tyraWire(), id: 's-1' })),
      ]),
    ].map((plan) => {
      renderButton(plan)
      const isOffered =
        screen.queryByRole('button', { name: combineRecordsLabel('Patient') }) !== null
      cleanup()
      return isOffered
    })

    expect(offered).toEqual([true, false, false, false])
  })

  it('opens the combine dialog, combines through the import’s action, and puts focus back on itself', async () => {
    const combineIncomingRecords = renderButton(planOfEntries([fromA, fromB]))
    const button = screen.getByRole('button', { name: combineRecordsLabel('Patient') })

    await userEvent.click(button)
    await tickAndCheck([A, B])
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect({
      combinations: combineIncomingRecords.mock.calls.map(([{ terminal, otherConstituents }]) => [
        terminal,
        otherConstituents,
      ]),
      open: screen.queryAllByRole('dialog').length,
      focused: document.activeElement === button,
    }).toEqual({
      combinations: [[RecordKeyed.keyOf(fromA), [RecordKeyed.keyOf(fromB)]]],
      open: 0,
      focused: true,
    })
  })

  it('hands focus to the heading over it when the combination leaves fewer than two records to combine, which takes it away', async () => {
    // Arrange — a page whose combination is applied to the plan it shows
    const Page = (): JSX.Element => {
      const [plan, setPlan] = useState(() => planOfEntries([fromA, fromB]))
      const headingRef = useRef<HTMLHeadingElement>(null)
      const [actions] = useState(() =>
        importActionsOf({
          combineIncomingRecords: () => {
            setPlan((before) => planWithRecordsCombined(before, { merged: fromB, kept: fromA }))
            return Promise.resolve('Changed')
          },
        })
      )
      return (
        <PlanContexts actions={actions}>
          <h3 ref={headingRef} tabIndex={-1}>
            Patient
          </h3>
          <CombineRecordsButton
            review={reviewedPlanOf(plan)}
            resourceType="Patient"
            fallbackFocus={headingRef}
          />
        </PlanContexts>
      )
    }
    render(<Page />)

    // Act
    await userEvent.click(screen.getByRole('button', { name: combineRecordsLabel('Patient') }))
    await tickAndCheck([A, B])
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    // Assert
    expect({
      offered: screen.queryByRole('button', { name: combineRecordsLabel('Patient') }) !== null,
      focused: document.activeElement?.textContent,
    }).toEqual({ offered: false, focused: 'Patient' })
  })
})
