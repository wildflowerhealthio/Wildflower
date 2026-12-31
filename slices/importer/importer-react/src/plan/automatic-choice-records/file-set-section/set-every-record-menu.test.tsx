import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { OnePerRecord, RecordChoice, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import {
  PlanResolution,
  type Review,
  ReviewMachine,
} from '@wildflowerhealthio/importer-core/review'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../../use-import-machine.ts'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import {
  newObservationOf,
  observationPlanOf,
  observationRowsOf,
  planOfEntries,
  planWithRecordsCombined,
  reviewedPlanOf,
} from '../../plan.test-helpers.ts'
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

  it('undoes the merge of a record of its rows merged into another, whichever item sets them', async () => {
    // Arrange — two new Observations, the second combined into the first
    const [kept, merged] = [newObservationOf(0), newObservationOf(1)]
    const combinedPlan = planWithRecordsCombined(planOfEntries([kept, merged]), { merged, kept })
    /** The review after `event`, as the Review machine gives it. */
    const reviewAfter = (event: ReviewMachine.Event): Review => {
      const outcome = ReviewMachine.apply({
        state: {
          review: reviewedPlanOf(combinedPlan),
          choicesNotCarriedOver: [],
          editsNotCarriedOver: [],
        },
        event,
      })
      if (outcome._tag !== 'Continues') throw new Error('The event changes the plan')
      return outcome.destination.review
    }
    let afterItem = reviewedPlanOf(combinedPlan)
    renderInPlanContexts(<SetEveryRecordMenu rows={observationRowsOf(combinedPlan)} />, {
      actions: {
        makeChoice: (keys, choice) => {
          afterItem = reviewAfter(ReviewMachine.Event.ChoiceMade({ keys: [...keys], choice }))
          return Promise.resolve('Changed')
        },
        resetChoices: (keys) => {
          afterItem = reviewAfter(ReviewMachine.Event.ChoicesReset({ keys: [...keys] }))
          return Promise.resolve('Changed')
        },
      },
    })
    /** How the plan counts the kept record and the merged one once `item` is picked. */
    const labelsAfter = async (item: string): Promise<readonly string[]> => {
      await chooseFromMenu(item)
      return OnePerRecord.inOrder(afterItem.resolution).map(PlanResolution.labelOf)
    }

    // Act and assert — the menu counts the merged record among those it sets
    expect({
      before: OnePerRecord.inOrder(reviewedPlanOf(combinedPlan).resolution).map(
        PlanResolution.labelOf
      ),
      createAll: await labelsAfter(createAllLabel(2)),
      dontAddAny: await labelsAfter(DONT_ADD_ANY_LABEL),
      reset: await labelsAfter(RESET_TO_SUGGESTED_LABEL),
    }).toEqual({
      before: ['Create', 'CombinedIntoNewRecord'],
      createAll: ['Create', 'Create'],
      dontAddAny: ['DontAdd', 'DontAdd'],
      reset: ['Create', 'Create'],
    })
  })
})
