import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  Suggestion,
  IncomingResource,
  OnePerRecord,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  type Review,
  ReviewMachine,
} from '@wildflowerhealthio/importer-core/review'
/**
 * Record sheet test helpers: reviews whose records reference each other,
 * and the records and referrers a sheet's sections are read for.
 *
 * @packageDocumentation
 */
import { recordWithCandidatesGraded } from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Option } from 'effect'

import { generatedBatchOf } from '../generated-batch.test-helpers.ts'
import * as PlanPageMemo from '../plan-page-memo.ts'
import {
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  READ_AT,
  reviewedPlanOf,
} from '../plan.test-helpers.ts'
import { type Referrer, referrersOf } from './use-referrers.ts'

/** The identifier system the test records are keyed by. */
const SYSTEM = 'https://a.example/id'

/** The generated batch as read: eight prescriptions for Tyra, and three Patients each referenced by a weight. */
const asRead = (): Review => ReviewMachine.startReviewing(generatedBatchOf(8)).review

/** The record of `review` whose file-set records are titled `title`, resolved. */
const resolvedOf = (review: Review, title: string): PlanResolution.ResolvedRecord =>
  Option.getOrThrow(
    Arr.findFirst(
      OnePerRecord.inOrder(review.resolution),
      ({ entry }) => entry.record.designation === title
    )
  )

/** The key of the record of `review` whose file-set records are titled `title`. */
const keyOf = (review: Review, title: string): RecordKey.Type =>
  RecordKeyed.keyOf(resolvedOf(review, title))

/** The referrers of `review`'s record titled `title`, as its sheet reads them (`referrersOf`). */
const referrersIn = (review: Review, title: string): readonly Referrer[] =>
  referrersOf(
    review,
    PlanPageMemo.referencedRecordsOf(PlanPageMemo.emptyWithReadAt(READ_AT), review.resolution),
    keyOf(review, title)
  )

/** The record of `review` titled `titled` as a referrer, referencing in `fields`, each reference keeping no display. */
const referrerOf = (
  review: Review,
  titled: string,
  ...fields: Arr.NonEmptyArray<string>
): Referrer => ({
  record: {
    key: keyOf(review, titled),
    resourceType: IncomingResource.resourceTypeOf(resolvedOf(review, titled)),
    title: titled,
    label: 'Create',
  },
  fields: Arr.map(fields, (field) => ({ field, display: Option.none() })),
})

/** A weight observation titled `title`, its subject `subject`, saved as new. */
const weightOf = (title: string, subject: object): PlanEntry.Type =>
  PlanEntry.make(
    recordWithCandidatesGraded(countingMinter(), {
      record: incomingRecordOf(
        { resourceType: 'Observation', status: 'final', code: { text: title }, subject },
        title
      ),
      searchResult: ResourceMatch.NothingFound(),
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/**
 * The review of a `resourceType` of the wire `fields` titled `title`, its
 * choice `choice`, and `weights` weights, none or more, naming it as their
 * subject by its identifier.
 */
const reviewOfReferenced = (
  resourceType: string,
  fields: object,
  title: string,
  choice: RecordChoice.Type,
  weights: number
): Review => {
  const byIdentifier = { type: resourceType, identifier: { system: SYSTEM, value: 'referenced' } }
  return reviewedPlanOf(
    planOfEntries([
      PlanEntry.make(
        recordWithCandidatesGraded(countingMinter(), {
          record: incomingRecordOf(
            { ...fields, resourceType, identifier: [{ system: SYSTEM, value: 'referenced' }] },
            title
          ),
          searchResult: ResourceMatch.NothingFound(),
          serverRecordUnderDerivedId: Option.none(),
        }),
        Suggestion.make(Option.some(choice), Suggestion.NoMatch())
      ),
      ...Array.from({ length: weights }, (_, index) =>
        weightOf(`Weight ${String(index)}`, byIdentifier)
      ),
    ])
  )
}

/**
 * Two Patients and a weight, each saved as new: Ann, keyed by `ann`, also
 * carries `bea`, the identifier Bea is keyed by, and only Bea carries
 * `bea-chart`. The weight names its subject and both of its performers by
 * `bea-chart`, and its focus by `bea`.
 */
const reviewOfSharedIdentifier = (): Review => {
  const minter = countingMinter()
  const byBea = { type: 'Patient', identifier: { system: SYSTEM, value: 'bea' } }
  const byBeaChart = { type: 'Patient', identifier: { system: SYSTEM, value: 'bea-chart' } }
  return reviewedPlanOf(
    planOfEntries(
      [
        incomingRecordOf(
          {
            resourceType: 'Patient',
            identifier: [
              { system: SYSTEM, value: 'ann' },
              { system: SYSTEM, value: 'bea' },
            ],
            name: [{ family: 'Ames', given: ['Ann'] }],
          },
          'Ann'
        ),
        incomingRecordOf(
          {
            resourceType: 'Patient',
            identifier: [
              { system: SYSTEM, value: 'bea' },
              { system: SYSTEM, value: 'bea-chart' },
            ],
            name: [{ family: 'Bell', given: ['Bea'] }],
          },
          'Bea'
        ),
        incomingRecordOf(
          {
            resourceType: 'Observation',
            status: 'final',
            code: { text: 'Weight' },
            subject: byBeaChart,
            performer: [byBeaChart, byBeaChart],
            focus: [byBea],
          },
          'Weight'
        ),
      ].map((record) =>
        PlanEntry.make(
          recordWithCandidatesGraded(minter, {
            record,
            searchResult: ResourceMatch.NothingFound(),
            serverRecordUnderDerivedId: Option.none(),
          }),
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
        )
      )
    )
  )
}

export {
  asRead,
  keyOf,
  referrerOf,
  referrersIn,
  resolvedOf,
  reviewOfReferenced,
  reviewOfSharedIdentifier,
  SYSTEM,
}
