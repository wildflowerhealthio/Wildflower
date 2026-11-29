/**
 * The kept records of an import: each server record the import's records
 * merge into, as a kept record with their merges in merge order
 * (`IncomingRecord.mergeOrder`).
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, Option, pipe, Record } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import * as KeptRecord from './kept-record.ts'

/** Each kept record, by its stored literal: the `Type/id` it is stored under. */
type Type = HashMap.HashMap<string, KeptRecord.Type>

/** No server record merged into yet. */
const empty: Type = HashMap.empty()

/**
 * A record of the plan beside the resource it merges in by its choice: its
 * resource as reviewed ({@link asReviewed}), as the fold over a plan in merge
 * order (`foldInMergeOrder`) merges it, or, when a plan is resolved, that
 * resource with its references resolved.
 */
interface MergingRecord {
  readonly planned: PlannedRecord.Type
  readonly resourceMergedIn: FhirResource
}

/** `planned` merging its resource as reviewed (`PlannedRecord.reviewedResourceOf`). */
const asReviewed = (planned: PlannedRecord.Type): MergingRecord => ({
  planned,
  resourceMergedIn: PlannedRecord.reviewedResourceOf(planned),
})

/** One merge beside the server record it goes into. */
interface MergeInto {
  readonly existing: FhirResourceWithId
  readonly merge: KeptRecord.Merge
}

/**
 * The merge `mergingRecord` makes: by its effective choice
 * (`PlannedRecord.effectiveChoice`), when that merges it into a stored
 * record, its resource with the fields the choice takes, replacing the kept
 * record's content whole when the resource is the reviewer's edit. `None`
 * for any other choice, or none.
 */
const mergeOf = ({ planned, resourceMergedIn }: MergingRecord): Option.Option<MergeInto> =>
  pipe(
    PlannedRecord.effectiveChoice(planned),
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.map(({ existing, fieldsTaken }) => ({
      existing,
      merge: { resourceMergedIn, fieldsTaken, isEdit: Option.isSome(planned.edit) },
    }))
  )

/**
 * The kept records `mergingRecords` merge into, each with every merge into
 * it ({@link mergeOf}) in merge order.
 *
 * @remarks
 * The records are put in merge order here (`IncomingRecord.inMergeOrder`:
 * decoded records before placeholders, each group in the order given),
 * whatever order they come in, the order the fold over a plan
 * (`foldInMergeOrder`) makes their merges in one at a time.
 */
const fromRecordChoices = (mergingRecords: readonly MergingRecord[]): Type =>
  pipe(
    IncomingRecord.inMergeOrder(mergingRecords, ({ planned }) => planned.record),
    Arr.filterMap(mergeOf),
    Arr.groupBy(({ existing }) => literalReferenceOf(existing)),
    Record.map((mergesInto) =>
      KeptRecord.make(
        Arr.headNonEmpty(mergesInto).existing,
        mergesInto.map(({ merge }) => merge)
      )
    ),
    Record.toEntries,
    HashMap.fromIterable
  )

/**
 * `keptRecords` with the merge `mergingRecord` makes ({@link mergeOf}) made
 * after the merges already in them; as they are when it makes none.
 *
 * @remarks
 * The step of the fold over a plan in merge order (`foldInMergeOrder`),
 * which reads the kept records between one record's choice and the next.
 * Any other caller builds them whole ({@link fromRecordChoices}).
 */
const withRecordChoice = (keptRecords: Type, mergingRecord: MergingRecord): Type =>
  Option.match(mergeOf(mergingRecord), {
    onNone: () => keptRecords,
    onSome: ({ existing, merge }) =>
      HashMap.modifyAt(keptRecords, literalReferenceOf(existing), (mergedSoFar) =>
        Option.some(
          KeptRecord.withMerge(
            Option.getOrElse(mergedSoFar, () => KeptRecord.make(existing, [])),
            merge
          )
        )
      ),
  })

/** `existing` as merged once the records of `keptRecords` that merge into it have (`KeptRecord.asMerged`); itself when none does. */
const asMergedIn = (keptRecords: Type, existing: FhirResourceWithId): FhirResourceWithId =>
  Option.match(HashMap.get(keptRecords, literalReferenceOf(existing)), {
    onNone: () => existing,
    onSome: KeptRecord.asMerged,
  })

export { asMergedIn, asReviewed, empty, fromRecordChoices, withRecordChoice }
export type { MergingRecord, Type }
