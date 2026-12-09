import { cleanup, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  ImportPlan,
  IncomingRecord,
  type PlanEntry,
  RecordChoice,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../../use-import-machine.ts'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import { stubNativeDialogPerTest } from '../../native-dialog.test-helpers.ts'
import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import { observationPlanOf, observationRowsOf } from '../../plan.test-helpers.ts'
import {
  createAllLabel,
  DONT_ADD_ANY_LABEL,
  RESET_TO_SUGGESTED_LABEL,
  setEveryLabel,
} from '../../wording/plan-text.ts'
import { SetEveryRecordMenu } from './set-every-record-menu.tsx'

/** Pick `item` off the Observation menu. */
const chooseFromMenu = async (item: string): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: setEveryLabel('Observation') }))
  await userEvent.click(screen.getByRole('menuitem', { name: item }))
}

afterEach(cleanup)
stubNativeDialogPerTest()

/** `plan` with `entry`'s record edited to its own resource. */
const withOwnResourceAsEdit = (plan: ImportPlan.Type, entry: PlanEntry.Type): ImportPlan.Type =>
  ImportPlan.setEdit(plan, entry.record.key, Option.some(IncomingRecord.resourceOf(entry.record)))

describe('SetEveryRecordMenu', () => {
  it('sets every record of its rows, the folded ones included, from each item', async () => {
    // Arrange — eight new Observations and two the same as stored ones
    const plan = observationPlanOf(8, 2)
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    const resetChoices = vi.fn<ImportActions['resetChoices']>()
    renderInPlanContexts(<SetEveryRecordMenu rows={observationRowsOf(plan)} />, {
      actions: { makeChoice, resetChoices },
    })

    // Act
    await chooseFromMenu(createAllLabel(10))
    await chooseFromMenu(DONT_ADD_ANY_LABEL)
    await chooseFromMenu(RESET_TO_SUGGESTED_LABEL)

    // Assert
    const everyKey = plan.entries.map(({ record }) => recordKeyText(record.key)).toSorted()
    expect(
      makeChoice.mock.calls.map(([keys, choice]) => [
        [...keys].map(recordKeyText).toSorted(),
        choice,
      ])
    ).toEqual([
      [everyKey, RecordChoice.SaveAsNewRecord()],
      [everyKey, RecordChoice.DontAdd()],
    ])
    expect(
      resetChoices.mock.calls.map(([keys]) => [...keys].map(recordKeyText).toSorted())
    ).toEqual([everyKey])
  })

  it('asks first when an item removes edits, saying how many, and sets nothing on Cancel', async () => {
    // Arrange — three new Observations, the first two edited
    const suggested = observationPlanOf(3, 0)
    const plan = Arr.reduce(Arr.take(suggested.entries, 2), suggested, withOwnResourceAsEdit)
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    renderInPlanContexts(<SetEveryRecordMenu rows={observationRowsOf(plan)} />, {
      actions: { makeChoice },
    })
    const confirm = (): HTMLElement => screen.getByRole('dialog', { name: 'Change the choices?' })

    // Act
    await chooseFromMenu(DONT_ADD_ANY_LABEL)
    const asked = within(confirm()).getByText(/^This also removes/u).textContent
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Cancel' }))
    const afterCancel = makeChoice.mock.calls.length
    await chooseFromMenu(DONT_ADD_ANY_LABEL)
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Change choices' }))

    // Assert
    expect({ asked, afterCancel, afterConfirm: makeChoice.mock.calls.length }).toEqual({
      asked: 'This also removes 2 edits.',
      afterCancel: 0,
      afterConfirm: 1,
    })
  })
})
