/**
 * Plan differences: the page's reading of what merging each record of an
 * import plan into each existing record it could merge into would change
 * (importer-core's `possibleMergesOf`).
 *
 * @packageDocumentation
 */
import { IdentifierUnion, MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type Difference,
  type PossibleMerge,
  type PossibleMerges,
  RecordChoice,
  type RecordKey,
} from '@wildflowerhealthio/importer-core'
import { Array as Arr, HashMap, HashSet, Match, Option } from 'effect'

/** The possible merges of the record under `key`; none when it has no existing record. */
const candidatesOf = (
  planDifferences: PossibleMerges,
  key: RecordKey.Type
): readonly PossibleMerge[] =>
  HashMap.get(planDifferences, key).pipe(Option.getOrElse((): readonly PossibleMerge[] => []))

/** The candidate of the record under `key` that is `existing`; `None` when none is. */
const candidateOf = (
  planDifferences: PossibleMerges,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<PossibleMerge> =>
  Arr.findFirst(candidatesOf(planDifferences, key), (candidate) =>
    sameStoredResource(candidate.existing, existing)
  )

/** Whether `field` is one of `candidate`'s differences. */
const differsOn = (candidate: PossibleMerge, field: string): boolean =>
  candidate.comparison.differences.some((difference) => difference.field === field)

/** Every field any of `candidates` differs on, each once, in the order they first come. */
const differingFieldsOf = (candidates: readonly PossibleMerge[]): readonly string[] =>
  Arr.dedupe(
    candidates.flatMap(({ comparison }) => comparison.differences.map(({ field }) => field))
  )

/**
 * How many of `differences` a merge taking `fieldsTaken` takes. A field
 * taken that is no longer one of `differences` (an earlier merge made it
 * agree) counts for nothing.
 */
const takenAmong = (
  differences: readonly Difference.Type[],
  fieldsTaken: HashSet.HashSet<string>
): number => Arr.filter(differences, ({ field }) => HashSet.has(fieldsTaken, field)).length

/** How much of a candidate's differences a merge into it takes ({@link takenShareOf}). */
interface TakenShare {
  readonly share: 'Every' | 'Some' | 'None'
  readonly taken: number
  readonly differing: number
}

/**
 * How much of `differences` a merge taking `fieldsTaken` takes, decided over
 * `differences` alone ({@link takenAmong}): `Every` one, `Some` of them or
 * `None`, with how many are taken of how many differ.
 */
const takenShareOf = (
  differences: readonly Difference.Type[],
  fieldsTaken: HashSet.HashSet<string>
): TakenShare => {
  const taken = takenAmong(differences, fieldsTaken)
  const differing = differences.length
  const share = Match.value(taken).pipe(
    Match.when(0, (): TakenShare['share'] => 'None'),
    Match.when(differing, (): TakenShare['share'] => 'Every'),
    Match.orElse((): TakenShare['share'] => 'Some')
  )
  return { share, taken, differing }
}

/**
 * The fields `choice` takes into `existing`, when it merges into it; `None`
 * for any other choice, or none.
 */
const fieldsTakenInto = (
  choice: Option.Option<RecordChoice.Type>,
  existing: FhirResourceWithId
): Option.Option<HashSet.HashSet<string>> =>
  choice.pipe(
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.filter((merge) => sameStoredResource(merge.existing, existing)),
    Option.map(({ fieldsTaken }) => fieldsTaken)
  )

/**
 * The qualified identifiers merging into `candidate` adds to it: those the
 * incoming record carries that the existing record lacks
 * (`IdentifierUnion.missingFrom`).
 */
const identifiersAddedBy = ({
  comparison,
}: Pick<PossibleMerge, 'comparison'>): readonly IdentifierAndReference.QualifiedIdentifierType[] =>
  IdentifierUnion.missingFrom(
    MatchQuery.qualifiedIdentifiersOf(comparison.existingWithContributionsApplied),
    comparison.incoming
  )

/**
 * Those of `statedIdentityFields`, the identity fields the incoming record
 * states, that none of `candidates` differs on; none when there are no
 * candidates to agree with.
 */
const sameIdentityFieldsOf = (
  statedIdentityFields: readonly string[],
  candidates: readonly PossibleMerge[]
): readonly string[] => {
  if (candidates.length === 0) return []
  const differing = differingFieldsOf(candidates)
  return statedIdentityFields.filter((field) => !differing.includes(field))
}

export {
  candidateOf,
  candidatesOf,
  differingFieldsOf,
  differsOn,
  fieldsTakenInto,
  identifiersAddedBy,
  sameIdentityFieldsOf,
  takenAmong,
  takenShareOf,
}
export type { TakenShare }
