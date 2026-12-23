/**
 * Merge sequences by record merged into: the merge sequence
 * (`MergeSequence.Type`) of each record the incoming records of an import
 * merge into, held under that record.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Option, pipe } from 'effect'

import { Contribution, ContributionsMemo, type MergeSequence } from '../domain/index.ts'

/**
 * The merge sequence (`MergeSequence.Type`) of each record merged into, by
 * that record. A record nothing contributes to is absent.
 *
 * @remarks
 * A `TextKeyedMap` keyed by the record merged into, told from another by its
 * literal (`literalReferenceOf`, its `Type/id`). So two instances of one
 * record's resource are one record.
 */
type Type = TextKeyedMap.Type<FhirResourceWithId, MergeSequence.Type>

/** No merge sequences: nothing contributed yet. */
const empty: Type = TextKeyedMap.empty(literalReferenceOf)

/**
 * The merge sequences of `contributions`: under each record merged into,
 * the contributions that go to it, in the order given.
 *
 * @param contributions - The contributions, in merge order
 */
const fromContributions = (contributions: readonly Contribution.Type[]): Type =>
  TextKeyedMap.fromGroupedEntries({
    textOf: literalReferenceOf,
    entries: contributions.map((contribution) => [contribution.into, contribution] as const),
  })

/**
 * `mergeSequencesByRecordMergedInto` with `contribution` added at the end of
 * the merge sequence of the record it goes to. When that record has none
 * yet, its merge sequence is `contribution` alone.
 */
const withContribution = (
  mergeSequencesByRecordMergedInto: Type,
  contribution: Contribution.Type
): Type => TextKeyedMap.appendAt(mergeSequencesByRecordMergedInto, contribution.into, contribution)

/**
 * `into` with the merge sequence `mergeSequencesByRecordMergedInto` holds for
 * it applied, the record `contributionsMemo` holds for that sequence
 * (`ContributionsMemo.intoWithContributionsApplied`); `into` itself when it
 * holds none. So the same contributions give back the same object.
 *
 * @remarks
 * The merge sequence is found by `into`'s literal. When its contributions
 * name the record through another instance of its resource, the result is
 * built from the first contribution's `into`, not from this one.
 */
const applyTo = (
  contributionsMemo: ContributionsMemo.Type,
  mergeSequencesByRecordMergedInto: Type,
  into: FhirResourceWithId
): FhirResourceWithId =>
  pipe(
    TextKeyedMap.get(mergeSequencesByRecordMergedInto, into),
    Option.map((mergeSequence) =>
      ContributionsMemo.intoWithContributionsApplied(contributionsMemo, mergeSequence)
    ),
    Option.getOrElse(() => into)
  )

/**
 * The resource each contribution to `into` brings (`Contribution.resourceOf`),
 * in merge order; none when nothing has merged into it.
 */
const resourcesMergedInto = (
  mergeSequencesByRecordMergedInto: Type,
  into: FhirResourceWithId
): readonly FhirResource[] =>
  TextKeyedMap.listAt(mergeSequencesByRecordMergedInto, into).map(Contribution.resourceOf)

export { applyTo, empty, fromContributions, resourcesMergedInto, withContribution }
export type { Type }
