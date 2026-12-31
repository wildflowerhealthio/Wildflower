// oxlint-disable import/max-dependencies -- renders a row's select under the page's contexts and the import's actions, from a plan built here with importer-core's test builders
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  Difference,
  ImportPlan,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { reasonHoldingMatchesOf } from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Data, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../../../native-dialog.test-helpers.ts'
import type { ImportActions } from '../../../../use-import-machine.ts'
import { ImportActionsProvider } from '../../../import-actions-provider.tsx'
import { importActionsOf, renderInPlanContexts } from '../../../plan-contexts.test-helpers.tsx'
import {
  automaticChoiceRowsOf,
  batchOf,
  exactMatches,
  incomingRecordOf,
  newObservationOf,
  planOfEntries,
  READ_AT,
  recordFoundBySearch,
  reviewedPlanOf,
  storedOf,
  tyraFrom,
  tyraWire,
} from '../../../plan.test-helpers.ts'
import {
  combineWithAnotherLabel,
  DONT_ADD_LABEL,
  onImportLabel,
  SAVE_AS_NEW_LABEL,
  SELECT_PLACEHOLDER,
} from '../../../wording/plan-text.ts'
import * as ReasonTag from '../../../wording/reason-tag.ts'
import * as AutomaticChoiceRecordRows from '../automatic-choice-record-rows.ts'
import { RowChoiceSelect } from './row-choice-select.tsx'

/** The row of `entry`, alone in its plan. */
const rowOf = (entry: PlanEntry.Type): AutomaticChoiceRecordRows.Row =>
  Option.getOrThrow(Arr.head(automaticChoiceRowsOf(reviewedPlanOf(planOfEntries([entry])))))

/** The row's choice, and the labels of its options in order. */
const shownChoice = (
  title: string
): { readonly options: readonly string[]; readonly selected: string } => {
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: onImportLabel(title) })
  return {
    options: [...select.options].map(({ textContent }) => textContent),
    selected: select.selectedOptions[0]?.textContent ?? '',
  }
}

/**
 * Tyra's Patient, found by identifier as a stored Tyra and combined into it,
 * edited to her own resource: an edit that starts from the merge, so every
 * other choice of her row removes it.
 */
const editedMergePlan = (): ImportPlan.Type => {
  const stored = storedOf({ ...tyraWire(), id: 's-1' })
  const found = recordFoundBySearch(
    incomingRecordOf(tyraWire({ gender: 'female' }), 'Patient/pat-7'),
    exactMatches(stored)
  )
  const entry = PlanEntry.make(
    found.record,
    Suggestion.make(
      Option.some(
        RecordChoice.mergeFillingGaps(stored, [Difference.FillsGap({ field: 'gender' })])
      ),
      reasonHoldingMatchesOf(found, { differences: [Difference.FillsGap({ field: 'gender' })] })
    )
  )
  return ImportPlan.setEdit(
    planOfEntries([entry]),
    RecordKeyed.keyOf(entry),
    Option.some(IncomingResource.resourceOf(entry))
  )
}

/**
 * The select of `plan`'s one row under `ImportActionsProvider` over the
 * Review machine reviewing `plan`, the screen's `changeChoices` being
 * `changeChoices`; returns the select.
 */
const renderUnderProvider = (
  plan: ImportPlan.Type,
  changeChoices: ImportActions['changeChoices']
): HTMLSelectElement => {
  const row = Option.getOrThrow(Arr.head(automaticChoiceRowsOf(reviewedPlanOf(plan))))
  renderInPlanContexts(
    <ImportActionsProvider
      actions={importActionsOf({ changeChoices })}
      reviewMachineState={ReviewMachine.startReviewing({ ...batchOf(plan), readAt: READ_AT, plan })}
    >
      <RowChoiceSelect row={row} openCombineDialog={Option.none()} />
    </ImportActionsProvider>
  )
  return screen.getByRole<HTMLSelectElement>('combobox', { name: onImportLabel(row.title) })
}

/**
 * Press `key` on focused `select` as Windows and Firefox do: while the key
 * is down its value moves to the option at `index` and `change` fires (an
 * arrow in the closed select, or Enter picking in its opened list).
 * user-event moves no select's value by key, so the change is fired here.
 */
const pressMovingTo = async (
  select: HTMLSelectElement,
  key: 'ArrowDown' | 'ArrowUp' | 'Enter',
  index: number
): Promise<void> => {
  await userEvent.keyboard(`{${key}>}`)
  fireEvent.change(select, { target: { value: String(index) } })
  await userEvent.keyboard(`{/${key}}`)
}

/** The confirm the provider asks with before a change of one record removes its edit, if open. */
const queryConfirm = (): HTMLElement | null =>
  screen.queryByRole('dialog', { name: 'Remove your edits to this record?' })

/** The screen's `changeChoices`, resolving `Changed` as the screen's does once it delivers. */
const changeChoicesChanging = (): ReturnType<typeof vi.fn<ImportActions['changeChoices']>> =>
  vi.fn<ImportActions['changeChoices']>(() => Promise.resolve('Changed'))

stubNativeDialogPerTest()

afterEach(cleanup)

describe('RowChoiceSelect', () => {
  it('selects the record’s choice and makes the one picked', async () => {
    const row = rowOf(newObservationOf(0))
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    renderInPlanContexts(<RowChoiceSelect row={row} openCombineDialog={Option.none()} />, {
      actions: { makeChoice },
    })
    const before = shownChoice(row.title)

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: onImportLabel(row.title) }),
      DONT_ADD_LABEL
    )

    expect({ before, made: makeChoice.mock.calls }).toEqual({
      before: { options: [SAVE_AS_NEW_LABEL, DONT_ADD_LABEL], selected: SAVE_AS_NEW_LABEL },
      made: [[[RecordKeyed.keyOf(row)], RecordChoice.DontAdd()]],
    })
  })

  it('leads with a disabled placeholder while the record’s choice is none of its choices', () => {
    // A merge into a stored record the row lists no possible merge into
    const elsewhere = storedOf({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'Elsewhere' },
      id: 's-elsewhere',
    })
    const row = rowOf(newObservationOf(0))
    const mergedElsewhere = AutomaticChoiceRecordRows.rowFromParts({
      label: row.label,
      referrers: row.referrers,
      title: row.title,
      detail: row.detail,
      reasonLine: row.reasonLine,
      recordsCombinedIntoIt: 0,
      keptRecordNameIfCombined: Option.none(),
      entry: Option.getOrThrow(
        Option.liftPredicate(
          PlanEntry.withChoice(row.entry, RecordChoice.mergeTakingNoField(elsewhere)),
          ReasonTag.isDecidedEntry
        )
      ),
      possibleMerges: Data.array([]),
    })
    renderInPlanContexts(
      <RowChoiceSelect row={mergedElsewhere} openCombineDialog={Option.none()} />
    )

    const placeholder = screen.getByRole<HTMLOptionElement>('option', { name: SELECT_PLACEHOLDER })
    expect([shownChoice(row.title), placeholder.disabled]).toEqual([
      {
        options: [SELECT_PLACEHOLDER, SAVE_AS_NEW_LABEL, DONT_ADD_LABEL],
        selected: SELECT_PLACEHOLDER,
      },
      true,
    ])
  })

  it('holds each choice arrowed to, asking nothing mid-sweep over an edited record, and asks for the one held on Enter', async () => {
    // Arrange
    const plan = editedMergePlan()
    const changeChoices = changeChoicesChanging()
    const select = renderUnderProvider(plan, changeChoices)
    act(() => {
      select.focus()
    })

    // Act
    await pressMovingTo(select, 'ArrowDown', 1)
    await pressMovingTo(select, 'ArrowDown', 2)
    const midSweep = {
      asked: queryConfirm() !== null,
      made: changeChoices.mock.calls.length,
      shown: select.selectedOptions[0]?.textContent,
    }
    await pressMovingTo(select, 'ArrowUp', 1)
    await userEvent.keyboard('{Enter}')
    const confirm = screen.getByRole('dialog', { name: 'Remove your edits to this record?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Change and remove edits' }))

    // Assert
    expect({ midSweep, made: changeChoices.mock.calls }).toEqual({
      midSweep: { asked: false, made: 0, shown: DONT_ADD_LABEL },
      made: [
        [
          ReviewMachine.Event.ChoiceMade({
            keys: plan.entries.map(RecordKeyed.keyOf),
            choice: RecordChoice.SaveAsNewRecord(),
          }),
        ],
      ],
    })
  })

  it('makes a choice held when focus leaves, and none once arrowed back to the record’s choice', async () => {
    // Arrange
    const row = rowOf(newObservationOf(0))
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    renderInPlanContexts(<RowChoiceSelect row={row} openCombineDialog={Option.none()} />, {
      actions: { makeChoice },
    })
    const select = screen.getByRole<HTMLSelectElement>('combobox', {
      name: onImportLabel(row.title),
    })
    act(() => {
      select.focus()
    })

    // Act
    await pressMovingTo(select, 'ArrowDown', 1)
    await pressMovingTo(select, 'ArrowUp', 0)
    act(() => {
      select.blur()
    })
    const madeBack = [...makeChoice.mock.calls]
    act(() => {
      select.focus()
    })
    await pressMovingTo(select, 'ArrowDown', 1)
    const madeHeld = [...makeChoice.mock.calls]
    act(() => {
      select.blur()
    })

    // Assert
    expect({ madeBack, madeHeld, made: makeChoice.mock.calls }).toEqual({
      madeBack: [],
      madeHeld: [],
      made: [[[RecordKeyed.keyOf(row)], RecordChoice.DontAdd()]],
    })
  })

  it('drops the choice held on Escape, making none when focus leaves', async () => {
    // Arrange
    const row = rowOf(newObservationOf(0))
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    renderInPlanContexts(<RowChoiceSelect row={row} openCombineDialog={Option.none()} />, {
      actions: { makeChoice },
    })
    const select = screen.getByRole<HTMLSelectElement>('combobox', {
      name: onImportLabel(row.title),
    })
    act(() => {
      select.focus()
    })

    // Act
    await pressMovingTo(select, 'ArrowDown', 1)
    await userEvent.keyboard('{Escape}')
    const shown = select.selectedOptions[0]?.textContent
    act(() => {
      select.blur()
    })

    // Assert
    expect({ shown, made: makeChoice.mock.calls }).toEqual({ shown: SAVE_AS_NEW_LABEL, made: [] })
  })

  it('makes a choice picked with Enter in the opened list at once', async () => {
    // Arrange
    const row = rowOf(newObservationOf(0))
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    renderInPlanContexts(<RowChoiceSelect row={row} openCombineDialog={Option.none()} />, {
      actions: { makeChoice },
    })
    const select = screen.getByRole<HTMLSelectElement>('combobox', {
      name: onImportLabel(row.title),
    })
    act(() => {
      select.focus()
    })

    // Act
    await pressMovingTo(select, 'Enter', 1)

    // Assert
    expect(makeChoice.mock.calls).toEqual([[[RecordKeyed.keyOf(row)], RecordChoice.DontAdd()]])
  })

  it('makes a choice picked with the pointer at once, dropping the one held', async () => {
    // Arrange
    const row = Option.getOrThrow(
      Arr.head(automaticChoiceRowsOf(reviewedPlanOf(editedMergePlan())))
    )
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    renderInPlanContexts(<RowChoiceSelect row={row} openCombineDialog={Option.none()} />, {
      actions: { makeChoice },
    })
    const select = screen.getByRole<HTMLSelectElement>('combobox', {
      name: onImportLabel(row.title),
    })
    act(() => {
      select.focus()
    })

    // Act
    await pressMovingTo(select, 'ArrowDown', 1)
    await userEvent.selectOptions(select, DONT_ADD_LABEL)
    act(() => {
      select.blur()
    })

    // Assert
    expect(makeChoice.mock.calls).toEqual([[[RecordKeyed.keyOf(row)], RecordChoice.DontAdd()]])
  })
})

describe('RowChoiceSelect, combining with another record', () => {
  const COMBINE_LABEL = combineWithAnotherLabel('Patient')

  /** Tyra's select, focused, offering to combine her, with what it calls: its choices are save as new, don't add, then the combine option. */
  const renderCombinable = (): {
    readonly select: HTMLSelectElement
    readonly key: RecordKey.Type
    readonly openCombineDialog: ReturnType<typeof vi.fn<(key: RecordKey.Type) => void>>
    readonly makeChoice: ReturnType<typeof vi.fn<ImportActions['makeChoice']>>
  } => {
    const row = rowOf(tyraFrom('a.har'))
    const openCombineDialog = vi.fn<(key: RecordKey.Type) => void>()
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    renderInPlanContexts(
      <RowChoiceSelect row={row} openCombineDialog={Option.some(openCombineDialog)} />,
      { actions: { makeChoice } }
    )
    const select = screen.getByRole<HTMLSelectElement>('combobox', {
      name: onImportLabel(row.title),
    })
    act(() => {
      select.focus()
    })
    return { select, key: RecordKeyed.keyOf(row), openCombineDialog, makeChoice }
  }

  it('opens the dialog for its record when picked, making no choice and showing the one it has', async () => {
    const { select, key, openCombineDialog, makeChoice } = renderCombinable()

    await userEvent.selectOptions(select, COMBINE_LABEL)

    expect({
      shown: shownChoice('Tyra Banks'),
      opened: openCombineDialog.mock.calls,
      made: makeChoice.mock.calls,
    }).toEqual({
      shown: {
        options: [SAVE_AS_NEW_LABEL, DONT_ADD_LABEL, COMBINE_LABEL],
        selected: SAVE_AS_NEW_LABEL,
      },
      opened: [[key]],
      made: [],
    })
  })

  it('opens the dialog on Enter once arrowed to, not as it is arrowed past', async () => {
    const { select, key, openCombineDialog, makeChoice } = renderCombinable()

    await pressMovingTo(select, 'ArrowDown', 2)
    const openedMidSweep = openCombineDialog.mock.calls.length
    await userEvent.keyboard('{Enter}')

    expect({
      openedMidSweep,
      opened: openCombineDialog.mock.calls,
      made: makeChoice.mock.calls,
      shown: select.selectedOptions[0]?.textContent,
    }).toEqual({ openedMidSweep: 0, opened: [[key]], made: [], shown: SAVE_AS_NEW_LABEL })
  })

  it('goes back to the record’s choice on a press once arrowed to, so picking it from the list opens the dialog', async () => {
    const { select, key, openCombineDialog } = renderCombinable()

    await pressMovingTo(select, 'ArrowDown', 2)
    fireEvent.pointerDown(select)
    const shownAsListOpens = select.selectedOptions[0]?.textContent
    fireEvent.change(select, { target: { value: '2' } })

    expect({ shownAsListOpens, opened: openCombineDialog.mock.calls }).toEqual({
      shownAsListOpens: SAVE_AS_NEW_LABEL,
      opened: [[key]],
    })
  })

  it('opens nothing and makes no choice when focus leaves with it arrowed to', async () => {
    const { select, openCombineDialog, makeChoice } = renderCombinable()

    await pressMovingTo(select, 'ArrowDown', 2)
    act(() => {
      select.blur()
    })

    expect({
      opened: openCombineDialog.mock.calls,
      made: makeChoice.mock.calls,
      shown: select.selectedOptions[0]?.textContent,
    }).toEqual({ opened: [], made: [], shown: SAVE_AS_NEW_LABEL })
  })
})
