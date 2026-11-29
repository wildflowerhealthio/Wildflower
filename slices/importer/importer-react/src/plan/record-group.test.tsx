import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  type ImportEvent,
  PlannedRecord,
  RecordChoice,
  MatchedRecord,
  Suggestion,
} from '@wildflowerhealthio/importer-core'
import { Array as Arr, Match, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { TestImportStateProvider } from '../import-state/import-state-provider.test-helpers.tsx'
import { reviewingState } from '../import-state/import-state.test-helpers.ts'
import { recordKeyText } from './decision-card-ids.ts'
import * as PlanSections from './plan-sections.ts'
import { DONT_ADD_ANY_LABEL, RESET_TO_SUGGESTED_LABEL, setEveryLabel } from './plan-text.ts'
import {
  batchCopiesOf,
  incomingRecordOf,
  planOfRecords,
  READ_AT,
  reviewedPlanOf,
  storedOf,
} from './plan.test-helpers.ts'
import { RecordGroup } from './record-group.tsx'

/** The wire of the `index`th Observation. */
const observationWire = (index: number): object => ({
  resourceType: 'Observation',
  status: 'final',
  code: { text: `Observation ${index}` },
})

/** A new Observation, suggested to be saved as new. */
const newObservation = (index: number): PlannedRecord.Type =>
  PlannedRecord.make(
    MatchedRecord.unmatched(incomingRecordOf(observationWire(index), `Observation/new-${index}`)),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/** An Observation the same as the stored one carrying its identifier, suggested to link to it. */
const storedObservation = (index: number): PlannedRecord.Type => {
  const stored = storedOf({ ...observationWire(index), id: `s-${index}` })
  return PlannedRecord.make(
    MatchedRecord.make({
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

describe('RecordGroup', () => {
  it('sets every record of the group from its menu, the rows not shown and those folded included', async () => {
    // Arrange — eight new Observations, six of them shown, and two the same as stored ones
    const plan = planOfRecords([
      ...Arr.makeBy(8, newObservation),
      ...Arr.makeBy(2, (index) => storedObservation(8 + index)),
    ])
    const group = Option.getOrThrow(
      Arr.head(PlanSections.sectionsOf(reviewedPlanOf(plan)).flatMap(({ groups }) => groups))
    )
    const onEvent = vi.fn<(event: ImportEvent.Type) => void>()
    render(
      <TestImportStateProvider
        state={reviewingState({ batchCopies: batchCopiesOf(plan), plan, readAt: READ_AT })}
        onEvent={onEvent}
      >
        <RecordGroup group={group} sectionTag="FileSet" />
      </TestImportStateProvider>
    )
    expect([screen.getAllByRole('combobox').length, group.folded.length]).toEqual([6, 2])

    // Act
    await chooseFromMenu(DONT_ADD_ANY_LABEL)
    await chooseFromMenu(RESET_TO_SUGGESTED_LABEL)

    // Assert
    const everyKey = plan.records.map(({ record }) => recordKeyText(record.key)).toSorted()
    expect(
      onEvent.mock.calls.map(([event]) =>
        Match.value(event).pipe(
          Match.tag('ChoiceMade', ({ keys, choice }) => ({
            keys: keys.map(recordKeyText).toSorted(),
            choice: Option.some(choice),
          })),
          Match.tag('ChoicesReset', ({ keys }) => ({
            keys: keys.map(recordKeyText).toSorted(),
            choice: Option.none(),
          })),
          Match.orElse((other) => other)
        )
      )
    ).toEqual([
      { keys: everyKey, choice: Option.some(RecordChoice.DontAdd()) },
      { keys: everyKey, choice: Option.none() },
    ])
  })
})
