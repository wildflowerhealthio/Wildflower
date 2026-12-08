import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  PlanEntry,
  RecordChoice,
  MatchedRecord,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../../use-import-machine.ts'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import {
  automaticChoiceSectionsOf,
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  READ_AT,
  reviewedPlanOf,
  storedOf,
} from '../../plan.test-helpers.ts'
import {
  DONT_ADD_ANY_LABEL,
  RESET_TO_SUGGESTED_LABEL,
  setEveryLabel,
} from '../../wording/plan-text.ts'
import { SetEveryRecordMenu } from '../file-set-section/set-every-record-menu.tsx'
import { ResourceTypeGroup } from './resource-type-group.tsx'

/** The wire of the `index`th Observation. */
const observationWire = (index: number): object => ({
  resourceType: 'Observation',
  status: 'final',
  code: { text: `Observation ${index}` },
})

/** A new Observation, suggested to be saved as new. */
const newObservation = (index: number): PlanEntry.Type =>
  PlanEntry.make(
    MatchedRecord.unmatched(incomingRecordOf(observationWire(index), `Observation/new-${index}`)),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/** An Observation the same as the stored one carrying its identifier, suggested to link to it. */
const storedObservation = (index: number): PlanEntry.Type => {
  const stored = storedOf({ ...observationWire(index), id: `s-${index}` })
  return PlanEntry.make(
    MatchedRecord.make(countingMinter(), {
      record: incomingRecordOf(observationWire(index), `Observation/same-${index}`),
      candidates: [{ resource: stored, grade: 'certain', by: 'identifier' }],
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(
      Option.some(RecordChoice.mergeTakingNoField(stored)),
      Suggestion.OneIdentifierMatch()
    )
  )
}

/** Pick `item` off the Observation group's menu. */
const chooseFromMenu = async (item: string): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: setEveryLabel('Observation') }))
  await userEvent.click(screen.getByRole('menuitem', { name: item }))
}

afterEach(cleanup)

describe('ResourceTypeGroup', () => {
  it('sets every record of the group from its menu, the rows not shown and those folded included', async () => {
    // Arrange — eight new Observations, six of them shown, and two the same as stored ones
    const plan = planOfEntries([
      ...Arr.makeBy(8, newObservation),
      ...Arr.makeBy(2, (index) => storedObservation(8 + index)),
    ])
    const observationRows = Option.getOrThrow(
      Arr.head(
        automaticChoiceSectionsOf(reviewedPlanOf(plan)).flatMap(
          ({ rowsByResourceType }) => rowsByResourceType
        )
      )
    )
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    const resetChoices = vi.fn<ImportActions['resetChoices']>()
    renderInPlanContexts(
      <ResourceTypeGroup
        rows={observationRows}
        menu={<SetEveryRecordMenu rows={observationRows} />}
        now={READ_AT}
        plan={plan}
      />,
      { actions: { makeChoice, resetChoices } }
    )
    expect([screen.getAllByRole('combobox').length, observationRows.folded.length]).toEqual([6, 2])

    // Act
    await chooseFromMenu(DONT_ADD_ANY_LABEL)
    await chooseFromMenu(RESET_TO_SUGGESTED_LABEL)

    // Assert
    const everyKey = plan.entries.map(({ record }) => recordKeyText(record.key))
    expect(
      makeChoice.mock.calls.map(([keys, choice]) => [
        [...keys].map(recordKeyText).toSorted(),
        choice,
      ])
    ).toEqual([[everyKey.toSorted(), RecordChoice.DontAdd()]])
    expect(
      resetChoices.mock.calls.map(([keys]) => [...keys].map(recordKeyText).toSorted())
    ).toEqual([everyKey.toSorted()])
  })
})
