/**
 * Merge sequences by existing record: the merge sequence
 * (`MergeSequence.Type`) of each existing record the incoming records of an
 * import merge into, held under that existing record.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Option, pipe } from 'effect'

import type * as Contribution from './contribution.ts'
import * as MergeSequence from './merge-sequence.ts'

/**
 * Each existing record's merge sequence (`MergeSequence.Type`), by the
 * existing record it goes to. An existing record nothing contributes to is
 * absent.
 *
 * @remarks
 * A `TextKeyedMap` keyed by the existing record, told from another by its
 * stored literal (`literalReferenceOf`, the `Type/id` it is stored under).
 * So two copies of one stored resource are one existing record.
 */
type Type = TextKeyedMap.Type<FhirResourceWithId, MergeSequence.Type>

/** No merge sequences: nothing contributed yet. */
const empty: Type = TextKeyedMap.empty(literalReferenceOf)

/**
 * The merge sequences of `contributions`: under each existing record, the
 * contributions that go to it, in the order given.
 *
 * @param contributions - The contributions, in merge order
 */
const fromContributions = (contributions: readonly Contribution.Type[]): Type =>
  TextKeyedMap.fromGroupedEntries({
    textOf: literalReferenceOf,
    entries: contributions.map((contribution) => [contribution.existing, contribution] as const),
  })

/**
 * `mergeSequencesByExistingRecord` with `contribution` added at the end of
 * the merge sequence of the existing record it goes to. When that record
 * has none yet, its merge sequence is `contribution` alone.
 */
const withContribution = (
  mergeSequencesByExistingRecord: Type,
  contribution: Contribution.Type
): Type =>
  TextKeyedMap.appendAt(mergeSequencesByExistingRecord, contribution.existing, contribution)

/**
 * `existing` with the merge sequence `mergeSequencesByExistingRecord` holds
 * for it applied (`MergeSequence.existingWithContributionsApplied`);
 * `existing` itself when it holds none.
 *
 * @remarks
 * The merge sequence is found by `existing`'s stored literal. When its
 * contributions name the record through another copy of its resource, the
 * result is built from the first contribution's `existing`, not from this
 * one.
 */
const applyTo = (
  mergeSequencesByExistingRecord: Type,
  existing: FhirResourceWithId
): FhirResourceWithId =>
  pipe(
    TextKeyedMap.get(mergeSequencesByExistingRecord, existing),
    Option.map(MergeSequence.existingWithContributionsApplied),
    Option.getOrElse(() => existing)
  )

/** Every merge sequence `mergeSequencesByExistingRecord` holds, one per existing record. */
const toValues = (mergeSequencesByExistingRecord: Type): readonly MergeSequence.Type[] =>
  TextKeyedMap.toValues(mergeSequencesByExistingRecord)

export { applyTo, empty, fromContributions, toValues, withContribution }
export type { Type }
