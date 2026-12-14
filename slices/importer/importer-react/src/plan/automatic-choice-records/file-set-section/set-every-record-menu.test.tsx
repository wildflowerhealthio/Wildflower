import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { RecordChoice, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../../use-import-machine.ts'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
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
    const everyKey = plan.entries
      .map(({ record }) => recordKeyText(RecordKeyed.keyOf(record)))
      .toSorted()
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
})
