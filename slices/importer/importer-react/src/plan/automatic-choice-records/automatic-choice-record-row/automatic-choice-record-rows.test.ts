import {
  IncomingResource,
  RecordWithCandidates,
  PlanEntry,
  RecordChoice,
  RecordKeyed,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { generatedBatchOf } from '../../generated-batch.test-helpers.ts'
import {
  automaticChoiceRowsOf,
  incomingRecordOf,
  newObservationOf,
  planOfEntries,
  reviewedPlanOf,
  tyraWire,
} from '../../plan.test-helpers.ts'
import * as AutomaticChoiceRecordRows from './automatic-choice-record-rows.ts'

describe('AutomaticChoiceRecordRows.rowFromResolved', () => {
  it('gives a person’s row a reason line that names its file, and another record’s row one that does not', () => {
    const newTyra = PlanEntry.make(
      RecordWithCandidates.nothingFound(incomingRecordOf(tyraWire(), 'Tyra')),
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    )

    const rows = automaticChoiceRowsOf(
      reviewedPlanOf(planOfEntries([newTyra, newObservationOf(0)]))
    )

    expect(
      rows.map((row) => [
        IncomingResource.resourceTypeOf(row),
        AutomaticChoiceRecordRows.isPerson(row),
        row.reasonLine.startsWith('a.har · '),
      ])
    ).toEqual([
      ['Patient', true, true],
      ['Observation', false, false],
    ])
  })

  it('says an implied record nothing written references is not written, and lists it after the new records and before the folded ones', () => {
    // Arrange — Rx 0, the only record naming Dr Unnamed, is not added
    const { review } = ReviewMachine.startReviewing(generatedBatchOf(6))
    const rx0 = Option.getOrThrow(
      Option.fromNullable(review.plan.entries.find(({ record }) => record.designation === 'Rx 0'))
    )
    const outcome = ReviewMachine.apply({
      state: { review, choicesNotKept: [], editsNotKept: [] },
      event: ReviewMachine.Event.ChoiceMade({
        keys: [RecordKeyed.keyOf(rx0)],
        choice: RecordChoice.DontAdd(),
      }),
    })
    if (outcome._tag !== 'Continues') throw new Error('A choice continues the review')

    // Act
    const rows = automaticChoiceRowsOf(outcome.destination.review)

    // Assert
    expect(
      rows
        .filter((row) => IncomingResource.resourceTypeOf(row) === 'Practitioner')
        .map((row) => [row.title, row.label, row.reasonLine])
    ).toEqual([
      [
        'Cole Cole',
        'Update',
        'a.har · Identifier match · 1 field differs · referenced by 1 record',
      ],
      ['Dee Dunn', 'Update', 'a.har · Identifier match · 2 fields differ · referenced by 1 record'],
      ['Bo Bell', 'Create', 'a.har · New · no match · referenced by 2 records'],
      [
        'Dr Unnamed',
        'Unneeded',
        'a.har · New · no match · referenced by 1 record · Not written: no record written references it',
      ],
      [
        'Ann Ames',
        'LinkToExisting',
        'a.har · Identifier match · same as existing · referenced by 1 record',
      ],
    ])
  })
})
