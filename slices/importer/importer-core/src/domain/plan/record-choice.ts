/**
 * A record choice: what the import does with one record.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Equal, type Equivalence, HashSet, Option } from 'effect'

import * as Difference from '../differences/difference.ts'
import type * as RecordKey from '../records/record-key.ts'

/**
 * Merge the record into an existing record or into another incoming one,
 * taking `fieldsTaken` from it, save the record as a new one, or don't add
 * it.
 *
 * @remarks
 * A merge is an incoming record going into another record: the record merged
 * into keeps its id, the incoming record's identifiers are added to it,
 * and references to the incoming record land on it. Identity always merges;
 * content merges only by the fields taken. `fieldsTaken` holds top-level
 * FHIR field names, so `identifier` is never one.
 *
 * `MergeIntoIncomingRecord` goes into the record this import saves as new
 * under `into`. It is in force only while that record is saved as new
 * (`ImportPlan.entryMergedIntoOf`); otherwise the record is undecided. It
 * holds a key, not a resource, so an edit of the other record leaves
 * nothing here to update.
 */
type Type = Data.TaggedEnum<{
  MergeIntoExistingRecord: {
    readonly existing: FhirResourceWithId
    readonly fieldsTaken: HashSet.HashSet<string>
  }
  MergeIntoIncomingRecord: {
    readonly into: RecordKey.Type
    readonly fieldsTaken: HashSet.HashSet<string>
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  SaveAsNewRecord: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  DontAdd: Record<never, never>
}>

const {
  MergeIntoExistingRecord,
  MergeIntoIncomingRecord,
  SaveAsNewRecord,
  DontAdd,
  $is: is,
  $match: match,
} = Data.taggedEnum<Type>()

/** A choice that merges the record into another: an existing record or an incoming one. */
type Merge = Data.TaggedEnum.Value<Type, 'MergeIntoExistingRecord' | 'MergeIntoIncomingRecord'>

/** Whether `choice` is a {@link Merge}. */
const isMerge = (choice: Type): choice is Merge =>
  choice._tag === 'MergeIntoExistingRecord' || choice._tag === 'MergeIntoIncomingRecord'

/** The field of every one of `differences`, whether it fills a gap or overwrites a value: what a merge taking them all takes. */
const fieldsOf = (differences: readonly Difference.Type[]): HashSet.HashSet<string> =>
  HashSet.fromIterable(differences.map(({ field }) => field))

/** The fields of those of `differences` that fill a gap. */
const fieldsFillingGapsOf = (differences: readonly Difference.Type[]): HashSet.HashSet<string> =>
  fieldsOf(differences.filter(Difference.is('FillsGap')))

/** Merge into `existing`, taking the fields of those of `differences` that fill one of its gaps. */
const mergeFillingGaps = (
  existing: FhirResourceWithId,
  differences: readonly Difference.Type[]
): Type => MergeIntoExistingRecord({ existing, fieldsTaken: fieldsFillingGapsOf(differences) })

/** The existing record `choice` merges into; `None` for every other choice. */
const existingIfMerge = (choice: Type): Option.Option<FhirResourceWithId> =>
  choice._tag === 'MergeIntoExistingRecord' ? Option.some(choice.existing) : Option.none()

/** The key of the incoming record `choice` merges into; `None` for every other choice. */
const incomingKeyIfMerge = (choice: Type): Option.Option<RecordKey.Type> =>
  choice._tag === 'MergeIntoIncomingRecord' ? Option.some(choice.into) : Option.none()

/**
 * Whether two merges go into one record: the same server record (by literal
 * reference), or the incoming record under the same key.
 */
const mergesIntoSameRecord: Equivalence.Equivalence<Merge> = (left, right) =>
  is('MergeIntoExistingRecord')(left)
    ? is('MergeIntoExistingRecord')(right) && sameStoredResource(left.existing, right.existing)
    : is('MergeIntoIncomingRecord')(right) && Equal.equals(left.into, right.into)

/**
 * Two choices are one when they have one tag and, for a merge, go into one
 * record ({@link mergesIntoSameRecord}) and take the same fields.
 */
const equivalence: Equivalence.Equivalence<Type> = (left, right) =>
  isMerge(left) && isMerge(right)
    ? mergesIntoSameRecord(left, right) && Equal.equals(left.fieldsTaken, right.fieldsTaken)
    : left._tag === right._tag

export {
  DontAdd,
  equivalence,
  existingIfMerge,
  fieldsFillingGapsOf,
  fieldsOf,
  incomingKeyIfMerge,
  is,
  isMerge,
  match,
  mergeFillingGaps,
  MergeIntoExistingRecord,
  MergeIntoIncomingRecord,
  mergesIntoSameRecord,
  SaveAsNewRecord,
}
export type { Merge, Type }
