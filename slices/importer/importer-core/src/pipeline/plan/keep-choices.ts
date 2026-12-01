/**
 * Keep choices: the reviewer's choices on one plan of a batch kept on
 * another plan of the same batch, read again under other settings.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, HashSet, Match, Option } from 'effect'

import type * as RecordKey from '../4-group/record-key.ts'
import type * as Contributions from '../merging/contributions.ts'
import type * as DifferencesMemo from '../merging/differences-of/differences-memo.ts'
import { decideInMergeOrder } from '../merging/walk-in-merge-order.ts'
import { comparisonOf } from './comparisons.ts'
import * as ImportPlan from './import-plan.ts'
import * as PlannedRecord from './planned-record.ts'
import * as RecordChoice from './record-choice.ts'

/**
 * The reviewer's choices kept on a plan read again. `plan` is that plan
 * with the choices kept. `keysNoLongerInPlan` are the keys of the records
 * the reviewer chose for that the plan read again holds no record under, in
 * the order of the plan the choices were made on.
 */
interface KeptChoices {
  readonly plan: ImportPlan.Type
  readonly keysNoLongerInPlan: readonly RecordKey.Type[]
}

/** The reviewer's choice of each record of `plan` they chose for, by its key. */
const reviewerChoicesOf = (
  plan: ImportPlan.Type
): HashMap.HashMap<RecordKey.Type, RecordChoice.Type> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.records, ({ record, chosen }) =>
      Option.map(chosen, (choice) => [record.key, choice] as const)
    )
  )

/**
 * `existing`, the server record a reviewer's merge names, as the plan read
 * again knows it. That is the resource `planned` lists for the same server
 * record (`PlannedRecord.existingRecordsOf`: its candidates and the record
 * under its derived id). When `planned` lists none, it is `existing` itself,
 * the reviewer's own (`ChosenByReviewer`).
 */
const reboundExistingOf = (
  planned: PlannedRecord.Type,
  existing: FhirResourceWithId
): FhirResourceWithId =>
  Arr.findFirst(PlannedRecord.existingRecordsOf(planned), ({ resource }) =>
    sameStoredResource(resource, existing)
  ).pipe(
    Option.map(({ resource }) => resource),
    Option.getOrElse(() => existing)
  )

/**
 * `choice` as it is kept on `planned`, a record of the plan read again,
 * handed the contributions ahead of it. A merge goes into its server record
 * as the plan read again found it ({@link reboundExistingOf}). Of its fields
 * taken, it keeps only those that differ from that record with the
 * contributions ahead applied (`comparisonOf`). Save as new and don't add
 * are kept as they are.
 */
const keptChoiceOf = (
  differencesMemo: DifferencesMemo.Type,
  contributionsAhead: Contributions.Type,
  planned: PlannedRecord.Type,
  choice: RecordChoice.Type
): RecordChoice.Type =>
  Match.value(choice).pipe(
    Match.tag('MergeIntoExistingRecord', ({ existing, fieldsTaken }) => {
      const rebound = reboundExistingOf(planned, existing)
      return RecordChoice.MergeIntoExistingRecord({
        existing: rebound,
        fieldsTaken: HashSet.intersection(
          fieldsTaken,
          HashSet.fromIterable(
            comparisonOf(differencesMemo, contributionsAhead, planned, rebound).differences.map(
              ({ field }) => field
            )
          )
        ),
      })
    }),
    Match.tag('SaveAsNewRecord', 'DontAdd', () => choice),
    Match.exhaustive
  )

/** The key of each record of `from` the reviewer chose for that `onto` holds no record under, in `from`'s order. */
const keysNoLongerInPlanOf = (
  from: ImportPlan.Type,
  onto: ImportPlan.Type
): readonly RecordKey.Type[] =>
  Arr.filterMap(from.records, ({ record, chosen }) =>
    Option.isSome(chosen) && Option.isNone(ImportPlan.get(onto, record.key))
      ? Option.some(record.key)
      : Option.none()
  )

/**
 * The reviewer's choices on `from` kept on `onto`, a plan of the same batch
 * read again under other settings.
 *
 * @param from - The plan the reviewer made choices on
 * @param onto - The plan of the batch as read again, as suggested
 * @returns `onto` with the reviewer's choice for each record `from` holds
 *   under the same key, beside the keys of the records the reviewer chose
 *   for that `onto` holds no record under
 *
 * @remarks
 * Only a reviewer's choice is kept (`PlannedRecord.chosen`), never a
 * suggestion. A record `from` holds no choice for has `onto`'s suggestion,
 * and so does a record only `onto` holds. A choice for a record only `from`
 * holds has nowhere to go, and its key is in `keysNoLongerInPlan`. A setting
 * that changes a record's key makes it another record: a health card
 * province changing a Patient's identifier, for example.
 *
 * Save as new and don't add are kept as they are. A kept merge can be
 * adjusted. It goes into the server record as `onto` found it, when `onto`
 * lists that server record for the record; else into the server record the
 * reviewer chose. It keeps only the fields taken that still differ from that
 * server record in the plan returned. So a field that is the same in both
 * never turns a link into an update.
 *
 * A record's differences depend on the contributions ahead of it in merge
 * order (`comparisonIn`). So the choices are kept in merge order
 * (`decideInMergeOrder`). When a record's choice is kept, every record ahead
 * of it holds its final choice, and the records after it do not count. Every
 * kept merge's fields taken are a subset of its differences in the plan
 * returned.
 *
 * A reviewer's edit (`PlannedRecord.edit`) is not kept: `onto`'s records
 * have their own.
 */
const keepChoices = ({
  from,
  onto,
}: {
  readonly from: ImportPlan.Type
  readonly onto: ImportPlan.Type
}): KeptChoices => {
  const reviewerChoices = reviewerChoicesOf(from)
  /** `planned` with the reviewer's choice of its record kept, when they made one. */
  const keepNext = (
    contributionsAhead: Contributions.Type,
    planned: PlannedRecord.Type
  ): PlannedRecord.Type =>
    Option.match(HashMap.get(reviewerChoices, planned.record.key), {
      onNone: () => planned,
      onSome: (choice) =>
        PlannedRecord.withChoice(
          planned,
          keptChoiceOf(onto.differencesMemo, contributionsAhead, planned, choice)
        ),
    })
  return {
    plan: ImportPlan.withRecords(onto, decideInMergeOrder(onto.records, keepNext)),
    keysNoLongerInPlan: keysNoLongerInPlanOf(from, onto),
  }
}

export { keepChoices }
export type { KeptChoices }
