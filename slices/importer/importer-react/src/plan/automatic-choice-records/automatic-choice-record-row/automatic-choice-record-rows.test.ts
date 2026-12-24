import {
  IncomingResource,
  RecordWithCandidates,
  PlanEntry,
  RecordChoice,
  RecordKeyed,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { generatedBatchOf } from '../../generated-batch.test-helpers.ts'
import {
  automaticChoiceRowsOf,
  incomingRecordOf,
  newObservationOf,
  planOfEntries,
  reviewedPlanOf,
  storedOf,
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
    const review = rxZeroChosen(RecordChoice.DontAdd())

    // Act
    const rows = automaticChoiceRowsOf(review)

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
        'a.har · New · no match · Not written: no record written references it',
      ],
      [
        'Ann Ames',
        'LinkToExisting',
        'a.har · Identifier match · same as existing · referenced by 1 record',
      ],
    ])
  })

  it('says an implied record whose one referrer is written without naming it is not written, counting no referrer', () => {
    // Arrange — Rx 0, the only record naming Dr Unnamed, updates a stored prescription that has no requester, taking only its status
    const storedRxZero = storedOf({
      resourceType: 'MedicationRequest',
      id: 's-rx-0',
      status: 'draft',
      intent: 'order',
      subject: { reference: 'Patient/s-pat' },
      medicationCodeableConcept: { text: 'Drug 0' },
    })
    const review = rxZeroChosen(
      RecordChoice.MergeIntoExistingRecord({
        existing: storedRxZero,
        fieldsTaken: HashSet.make('status'),
      })
    )

    // Act
    const rows = automaticChoiceRowsOf(review)

    // Assert
    expect(
      rows
        .filter(({ title }) => title === 'Drug 0 · active' || title === 'Dr Unnamed')
        .map((row) => [row.title, row.label, row.reasonLine])
    ).toEqual([
      [
        'Dr Unnamed',
        'Unneeded',
        'a.har · New · no match · Not written: no record written references it',
      ],
      ['Drug 0 · active', 'Update', 'New · no match'],
    ])
  })
})

/** The review of the generated batch of six prescriptions (`generatedBatchOf`), `choice` made for Rx 0, the only record naming Dr Unnamed. */
const rxZeroChosen = (choice: RecordChoice.Type): Review => {
  const { review } = ReviewMachine.startReviewing(generatedBatchOf(6))
  const rxZero = Option.getOrThrow(
    Option.fromNullable(review.plan.entries.find(({ record }) => record.designation === 'Rx 0'))
  )
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    event: ReviewMachine.Event.ChoiceMade({ keys: [RecordKeyed.keyOf(rxZero)], choice }),
  })
  if (outcome._tag !== 'Continues') throw new Error('A choice continues the review')
  return outcome.destination.review
}
