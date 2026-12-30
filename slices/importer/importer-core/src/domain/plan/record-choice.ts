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
 * Merge the record into an existing record, taking `fieldsTaken` from the
 * import, merge it into another incoming record, save the record as a new
 * one, or don't add it.
 *
 * @remarks
 * A merge is an incoming record going into an existing record: the
 * existing record keeps its id, the incoming record's identifiers are added to it,
 * and references to the incoming record land on it. Identity always merges;
 * content merges only by the fields taken. `fieldsTaken` holds top-level
 * FHIR field names, so `identifier` is never one.
 *
 * Records merged together are the constituents of one record. One of them
 * is terminal: its choice decides where they all go
 * (`ImportPlan.terminalEntryOf`). Every constituent gives its identifiers,
 * and the references to it, to that record. Content comes from the terminal
 * constituent, plus whatever the reviewer's edit takes from the others.
 *
 * `MergeIntoIncomingRecord` says the record is the same thing as the
 * incoming record under `recordMergedInto`, the next constituent along the
 * chain. It takes no field: nothing is written for the record, and what
 * becomes of it is read from its terminal record, never from this choice
 * alone. It holds a key, not a resource, so nothing here changes when the
 * other record is edited or chosen for.
 */
type Type = Data.TaggedEnum<{
  MergeIntoExistingRecord: {
    readonly existing: FhirResourceWithId
    readonly fieldsTaken: HashSet.HashSet<string>
  }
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
  MergeIntoIncomingRecord,
  SaveAsNewRecord,
  DontAdd,
  $is: is,
  $match: match,
} = Data.taggedEnum<Type>()

/**
 * A terminal choice: one that decides by itself what becomes of a record
 * (merge into an existing record, save as new, don't add), as against
 * `MergeIntoIncomingRecord`, which names the next constituent along the
 * merge chain. A terminal record (`ImportPlan.terminalEntryOf`) holds one,
 * or none.
 */
type Terminal = Data.TaggedEnum.Value<
  Type,
  'MergeIntoExistingRecord' | 'SaveAsNewRecord' | 'DontAdd'
>

/** Whether `choice` is a terminal choice ({@link Terminal}). */
const isTerminal = (choice: Type): choice is Terminal => !is('MergeIntoIncomingRecord')(choice)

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

/** The existing record `choice` merges into; `None` for every other choice. */
const existingRecordIfMergeIntoExisting = (choice: Type): Option.Option<FhirResourceWithId> =>
  Option.liftPredicate(choice, is('MergeIntoExistingRecord')).pipe(
    Option.map(({ existing }) => existing)
  )

/** The key of the incoming record `choice` merges into; `None` for every other choice. */
const recordKeyIfMergeIntoIncoming = (choice: Type): Option.Option<RecordKey.Type> =>
  Option.liftPredicate(choice, is('MergeIntoIncomingRecord')).pipe(
    Option.map(({ recordMergedInto }) => recordMergedInto)
  )

/** Whether two existing records, or none on both sides, are one server record (`sameStoredResource`). */
const sameExistingRecordIfAny = Option.getEquivalence(sameStoredResource)

/**
 * Whether two choices merge into the same record: the same existing record
 * (by literal reference), the incoming record under the same key, or
 * neither merges.
 */
const mergesIntoSameRecord: Equivalence.Equivalence<Type> = (left, right) =>
  sameExistingRecordIfAny(
    existingRecordIfMergeIntoExisting(left),
    existingRecordIfMergeIntoExisting(right)
  ) && Equal.equals(recordKeyIfMergeIntoIncoming(left), recordKeyIfMergeIntoIncoming(right))

/**
 * Two choices are one when they have one tag and, for a merge, go into one
 * record ({@link mergesIntoSameRecord}), a merge into an existing record
 * taking the same fields.
 */
const equivalence: Equivalence.Equivalence<Type> = (left, right) =>
  is('MergeIntoExistingRecord')(left) && is('MergeIntoExistingRecord')(right)
    ? mergesIntoSameRecord(left, right) && Equal.equals(left.fieldsTaken, right.fieldsTaken)
    : left._tag === right._tag && mergesIntoSameRecord(left, right)

export {
  DontAdd,
  equivalence,
  existingRecordIfMergeIntoExisting,
  is,
  isTerminal,
  match,
  MergeIntoExistingRecord,
  MergeIntoIncomingRecord,
  mergeFillingGaps,
  mergesIntoSameRecord,
  mergeTakingEveryField,
  mergeTakingNoField,
  recordKeyIfMergeIntoIncoming,
  SaveAsNewRecord,
}
export type { Terminal, Type }
