import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { PlanEntry, RecordChoice, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Data, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../../../use-import-machine.ts'
import { renderInPlanContexts } from '../../../plan-contexts.test-helpers.tsx'
import {
  automaticChoiceRowsOf,
  newObservationOf,
  planOfEntries,
  reviewedPlanOf,
  storedOf,
} from '../../../plan.test-helpers.ts'
import {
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

afterEach(cleanup)

describe('RowChoiceSelect', () => {
  it('selects the record’s choice and makes the one picked', async () => {
    const row = rowOf(newObservationOf(0))
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    renderInPlanContexts(<RowChoiceSelect row={row} />, { actions: { makeChoice } })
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
      suggestedDifferences: row.suggestedDifferences,
      title: row.title,
      detail: row.detail,
      reasonLine: row.reasonLine,
      entry: Option.getOrThrow(
        Option.liftPredicate(
          PlanEntry.withChoice(row.entry, RecordChoice.mergeTakingNoField(elsewhere)),
          ReasonTag.isDecidedEntry
        )
      ),
      possibleMerges: Data.array([]),
    })
    renderInPlanContexts(<RowChoiceSelect row={mergedElsewhere} />)

    const placeholder = screen.getByRole<HTMLOptionElement>('option', { name: SELECT_PLACEHOLDER })
    expect([shownChoice(row.title), placeholder.disabled]).toEqual([
      {
        options: [SELECT_PLACEHOLDER, SAVE_AS_NEW_LABEL, DONT_ADD_LABEL],
        selected: SELECT_PLACEHOLDER,
      },
      true,
    ])
  })
})
