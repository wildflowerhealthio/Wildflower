/**
 * A record choice: what the import does with one record.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Equal, type Equivalence, HashSet, Option } from 'effect'

import * as Difference from '../differences/difference.ts'

/**
 * Merge the record into an existing record, taking `fieldsTaken` from the
 * import, save the record as a new one, or don't add it.
 *
 * @remarks
 * A merge is an incoming record going into an existing record: the
 * existing record keeps its id, the incoming record's identifiers are added to it,
 * and references to the incoming record land on it. Identity always merges;
 * content merges only by the fields taken. `fieldsTaken` holds top-level
 * FHIR field names, so `identifier` is never one.
 *
 * SKETCH (#1470). `MergeIntoIncomingRecord` says the record is the same
 * thing as the incoming record under `recordMergedInto`. It merges identity
 * alone, so it takes no field: nothing is written for the record, a
 * reference to it lands where one to the other record lands, and its
 * identifiers are added wherever that record's go. What becomes of it is
 * read from the record that prevails (`ImportPlan.prevailingEntryOf`), never
 * from this choice alone. It holds a key, not a resource, so nothing here
 * changes when the other record is edited or chosen for.
 */
type Type = Data.TaggedEnum<{
  MergeIntoExistingRecord: {
    readonly existing: FhirResourceWithId
    readonly fieldsTaken: HashSet.HashSet<string>
  }
  // SKETCH (#1470)
  MergeIntoIncomingRecord: {
    readonly recordMergedInto: RecordKey.Type
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  SaveAsNewRecord: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  DontAdd: Record<never, never>
}>

const {
  MergeIntoExistingRecord,
  SaveAsNewRecord,
  DontAdd,
  $is: is,
  $match: match,
} = Data.taggedEnum<Type>()

/**
 * Merge into `existing`, taking the field of every one of `differences`,
 * whether it fills a gap or overwrites a value.
 */
const mergeTakingEveryField = (
  existing: FhirResourceWithId,
  differences: readonly Difference.Type[]
): Type =>
  MergeIntoExistingRecord({
    existing,
    fieldsTaken: HashSet.fromIterable(differences.map(({ field }) => field)),
  })

/** Merge into `existing`, taking the fields of those of `differences` that fill one of its gaps. */
const mergeFillingGaps = (
  existing: FhirResourceWithId,
  differences: readonly Difference.Type[]
): Type => mergeTakingEveryField(existing, differences.filter(Difference.is('FillsGap')))

/** Merge into `existing`, taking none of the import's fields. */
const mergeTakingNoField = (existing: FhirResourceWithId): Type =>
  MergeIntoExistingRecord({ existing, fieldsTaken: HashSet.empty() })

/**
 * SKETCH (#1470). The key of the incoming record `choice` merges into;
 * `None` for every other choice. Named for its one case, as
 * {@link existingIfMerge} becomes `existingRecordIfMergeIntoExisting`.
 */
declare const recordKeyIfMergeIntoIncoming: (choice: Type) => Option.Option<RecordKey.Type>

/** The existing record `choice` merges into; `None` for Save as new and Don't add. */
const existingIfMerge = (choice: Type): Option.Option<FhirResourceWithId> =>
  Option.liftPredicate(choice, is('MergeIntoExistingRecord')).pipe(
    Option.map(({ existing }) => existing)
  )

/**
 * Two choices are one when they have one tag and, for a merge into an
 * existing record, name one server record (by literal reference) and take
 * the same fields.
 */
const equivalence: Equivalence.Equivalence<Type> = (left, right) =>
  is('MergeIntoExistingRecord')(left) && is('MergeIntoExistingRecord')(right)
    ? sameStoredResource(left.existing, right.existing) &&
      Equal.equals(left.fieldsTaken, right.fieldsTaken)
    : left._tag === right._tag

export {
  DontAdd,
  equivalence,
  existingIfMerge,
  is,
  match,
  MergeIntoExistingRecord,
  mergeFillingGaps,
  mergeTakingEveryField,
  mergeTakingNoField,
  SaveAsNewRecord,
}
export type { Type }
