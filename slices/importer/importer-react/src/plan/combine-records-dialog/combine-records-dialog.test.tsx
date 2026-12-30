import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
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
  editRemovedByLaterChoiceLine,
  KEPT_RECORD_TAG,
  IDENTIFIERS_CHANGED_MESSAGE,
  madeFromLine,
  COMBINE_EXPLANATION,
  COMBINE_RECORDS_LABEL,
  COMBINE_RECORDS_TITLE,
  COMBINED_RECORD_JSON_LABEL,
  notCombinedLine,
  combinedRecordJsonLine,
  combineRecordsLabel,
  combinationReplacesEditsLine,
  TICK_TWO_OR_MORE_LABEL,
  tickRecordsHeading,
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
      combineIncomingRecords={combineIncomingRecords}
      onClosed={onClosed}
    />
  )
  return { combineIncomingRecords, onClosed }
}

const dialog = (): HTMLElement => screen.getByRole('dialog', { name: COMBINE_RECORDS_TITLE })

/** Tick the records named, in that order, and go on to the merged record. */
const tickAndCheck = async (names: readonly string[]): Promise<void> => {
  for (const name of names) {
    // oxlint-disable-next-line no-await-in-loop -- one click after another, as a reviewer ticks
    await userEvent.click(screen.getByRole('checkbox', { name }))
  }
  await userEvent.click(screen.getByRole('button', { name: CHECK_COMBINED_RECORD_LABEL }))
}

/** The merged record's JSON field. */
const combinedJson = (): HTMLTextAreaElement =>
  screen.getByLabelText<HTMLTextAreaElement>(COMBINED_RECORD_JSON_LABEL)

/** Replace the merged record's JSON with `json`. */
const typeCombinedJson = async (json: string): Promise<void> => {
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
        'Tyra Banks1990-01-02 · femaleImported · a.har and b.harSaved as new · 1 record merged into it',
        false,
      ],
      ['Tyra Banks1990-01-02Imported · c.harSaved as new', false],
      [
        `Tyra Banks1990-01-02Imported · d.harGoes into the existing record Tyra Banks${CANNOT_BE_COMBINED_LINE}`,
        true,
      ],
    ])
  })

  it('tags the record the others are merged into Kept once two are ticked, whatever order they were ticked in, and no record before', async () => {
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

    const sources = [...dialog().querySelectorAll('details')].map((source) => ({
      name: source.querySelector('summary')?.textContent,
      readOnly: source.querySelector('textarea')?.readOnly,
      open: source.open,
    }))
    expect({
      line:
        screen.queryByText(
          combinedRecordJsonLine({ keptRecord: A, whereItGoes: WhereKeptRecordGoes.SavedAsNew() })
        ) !== null,
      focused: document.activeElement === combinedJson(),
      seeded: JSON.parse(combinedJson().value) as unknown,
      sources,
    }).toEqual({
      line: true,
      focused: true,
      seeded: {
        resourceType: 'Patient',
        ...tyraWire(),
        ...identifiedBy('a-1'),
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

  it('merges the others into the first in the import with the merged record as its edit, and closes', async () => {
    const { combineIncomingRecords, onClosed } = renderDialog()

    await tickAndCheck([B, C, A])
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect({
      merges: combineIncomingRecords.mock.calls.map(
        ([{ terminal, otherConstituents, editOfTerminal }]) => ({
          terminal,
          otherConstituents,
          edit: fieldsOfEdit(editOfTerminal),
        })
      ),
      closed: onClosed.mock.calls.length,
    }).toEqual({
      merges: [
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

  it('makes the merge with the JSON as the reviewer changed it', async () => {
    const { combineIncomingRecords } = renderDialog()

    await tickAndCheck([A, B])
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

  it('makes no edit when the merged record is the kept record as it stands', async () => {
    const plain = [tyraFrom('x.har'), tyraFrom('y.har')]
    const { combineIncomingRecords } = renderDialog(planOfEntries(plain))

    await tickAndCheck(['Tyra Banks from x.har', 'Tyra Banks from y.har'])
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect(combineIncomingRecords.mock.calls.map(([{ editOfTerminal }]) => editOfTerminal)).toEqual(
      [Option.none()]
    )
  })

  it('refuses an edit that changes the identifiers, above the actions, and stays open with nothing merged', async () => {
    const { combineIncomingRecords, onClosed } = renderDialog()

    await tickAndCheck([A, B])
    await typeCombinedJson(combinedJson().value.replace('a-1', 'a-9'))
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    const refusal = within(dialog()).getByRole('alert')
    const mergeButton = screen.getByRole('button', { name: COMBINE_RECORDS_LABEL })
    expect({
      refusalSaysWhy: refusal.textContent.includes(IDENTIFIERS_CHANGED_MESSAGE),
      refusalIsAboveActions:
        (refusal.compareDocumentPosition(mergeButton) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      merges: combineIncomingRecords.mock.calls.length,
      closed: onClosed.mock.calls.length,
    }).toEqual({ refusalSaysWhy: true, refusalIsAboveActions: true, merges: 0, closed: 0 })
  })

  it('goes back to the list with the ticks as they were, keeps what was typed while they stay, makes the merged record anew for another selection, and changes nothing on Cancel', async () => {
    const { combineIncomingRecords, onClosed } = renderDialog()

    await tickAndCheck([A, B])
    await typeCombinedJson('{}')
    await userEvent.click(screen.getByRole('button', { name: BACK_LABEL }))
    const tickedOnceBack = within(dialog())
      .getAllByRole<HTMLInputElement>('checkbox')
      .map((checkbox) => checkbox.checked)
    await tickAndCheck([])
    const typedKept = combinedJson().value
    const hasFocusAgain = document.activeElement === combinedJson()
    await userEvent.click(screen.getByRole('button', { name: BACK_LABEL }))
    await tickAndCheck([C])
    const seededAgain = JSON.parse(combinedJson().value) as unknown
    await userEvent.click(screen.getByRole('button', { name: CANCEL_LABEL }))

    expect(seededAgain).toMatchObject({ gender: 'female', maritalStatus: { text: 'Married' } })
    expect({
      tickedOnceBack,
      typedKept,
      hasFocusAgain,
      merges: combineIncomingRecords.mock.calls.length,
      closed: onClosed.mock.calls.length,
    }).toEqual({
      tickedOnceBack: [true, true, false],
      typedKept: '{}',
      hasFocusAgain: true,
      merges: 0,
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
    const seededFromEdit = combinedJson().value.includes('"other"')
    const saysEditsReplaced = screen.queryByText(combinationReplacesEditsLine(1)) !== null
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

    const said = within(dialog()).getByText(
      notCombinedLine({ keptRecord: A, whereItGoes: WhereKeptRecordGoes.SavedAsNew() })
    )
    const mergeButton = screen.getByRole('button', { name: COMBINE_RECORDS_LABEL })
    expect({
      isAboveActions:
        (said.compareDocumentPosition(mergeButton) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      saysMadeFromOthers:
        screen.queryByText(
          madeFromLine({
            keptRecord: A,
            whereItGoes: WhereKeptRecordGoes.SavedAsNew(),
            isAnyValueSetAside: false,
          })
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

    // Act — merged while undecided, then the server record chosen for the kept record
    await tickAndCheck(['Tyra Banks from u.har', B])
    const mergeButton = screen.getByRole('button', { name: COMBINE_RECORDS_LABEL })
    await userEvent.click(mergeButton)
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

  it('makes the merged record once for a selection, however much is typed', async () => {
    renderDialog()
    const madeBefore = vi.mocked(synthesizedCombinationOf).mock.calls.length

    await tickAndCheck([A, B, C])
    const madeAtStepTwo = vi.mocked(synthesizedCombinationOf).mock.calls.length - madeBefore
    await userEvent.type(combinedJson(), '   ')

    expect({
      madeAtStepTwo,
      madeSince: vi.mocked(synthesizedCombinationOf).mock.calls.length - madeBefore - madeAtStepTwo,
    }).toEqual({ madeAtStepTwo: 1, madeSince: 0 })
  })

  it('says the merged record’s JSON replaces the edits of the ticked records, whose edits it was made from', async () => {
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

    expect({
      says: screen.queryByText(combinationReplacesEditsLine(1)) !== null,
      // The edit of b.har's Tyra took her phone number away, so the merged record has none.
      seededHasPhone: combinedJson().value.includes('555-0100'),
    }).toEqual({ says: true, seededHasPhone: false })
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

  it('is offered only while two or more records of the type can be merged', () => {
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

  it('opens the merge dialog, merges through the import’s action, and puts focus back on itself', async () => {
    const combineIncomingRecords = renderButton(planOfEntries([fromA, fromB]))
    const button = screen.getByRole('button', { name: combineRecordsLabel('Patient') })

    await userEvent.click(button)
    await tickAndCheck([A, B])
    await userEvent.click(screen.getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect({
      merges: combineIncomingRecords.mock.calls.map(([{ terminal, otherConstituents }]) => [
        terminal,
        otherConstituents,
      ]),
      open: screen.queryAllByRole('dialog').length,
      focused: document.activeElement === button,
    }).toEqual({
      merges: [[RecordKeyed.keyOf(fromA), [RecordKeyed.keyOf(fromB)]]],
      open: 0,
      focused: true,
    })
  })

  it('hands focus to the heading over it when the merge leaves fewer than two records to merge, which takes it away', async () => {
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
