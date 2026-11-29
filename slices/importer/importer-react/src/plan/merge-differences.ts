/**
 * Merge differences: the page's reading of what merging each record of an
 * import plan into each existing record it could merge into would change,
 * off the plan's possible merges (importer-core's `possibleMergesOf`).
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

/** No possible merge: one empty list for every record with no existing record, so a memoised component handed it is handed the same value. */
const NO_POSSIBLE_MERGES: readonly PossibleMerge[] = []

/** The possible merges of the record under `key`; none when it has no existing record. */
const possibleMergesOfRecord = (
  possibleMerges: PossibleMerges,
  key: RecordKey.Type
): readonly PossibleMerge[] =>
  HashMap.get(possibleMerges, key).pipe(Option.getOrElse(() => NO_POSSIBLE_MERGES))

/** The possible merge of the record under `key` into `existing`; `None` when it has none. */
const possibleMergeInto = (
  possibleMerges: PossibleMerges,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<PossibleMerge> =>
  Arr.findFirst(possibleMergesOfRecord(possibleMerges, key), (possibleMerge) =>
    sameStoredResource(possibleMerge.existing, existing)
  )

/** Whether `field` is one of `possibleMerge`'s differences. */
const differsOn = (possibleMerge: PossibleMerge, field: string): boolean =>
  possibleMerge.inPlan.differences.some((difference) => difference.field === field)

/** Every field any of `possibleMerges` differs on, each once, in the order they first come. */
const differingFieldsOf = (possibleMerges: readonly PossibleMerge[]): readonly string[] =>
  Arr.dedupe(possibleMerges.flatMap(({ inPlan }) => inPlan.differences.map(({ field }) => field)))

/**
 * How many of `differences` a merge taking `fieldsTaken` takes. A field
 * taken that is no longer one of `differences` (an earlier merge made it
 * agree) counts for nothing.
 */
const takenAmong = (
  differences: readonly Difference.Type[],
  fieldsTaken: HashSet.HashSet<string>
): number => Arr.filter(differences, ({ field }) => HashSet.has(fieldsTaken, field)).length

/** How much of a possible merge's differences a merge into it takes ({@link takenShareOf}). */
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
 * The qualified identifiers merging into `possibleMerge` adds to it: those the
 * incoming record carries that the kept record lacks
 * (`IdentifierUnion.missingFrom`).
 */
const identifiersAddedBy = ({
  inPlan,
}: Pick<PossibleMerge, 'inPlan'>): readonly IdentifierAndReference.QualifiedIdentifierType[] =>
  IdentifierUnion.missingFrom(MatchQuery.qualifiedIdentifiersOf(inPlan.kept), inPlan.incoming)

/**
 * Those of `statedIdentityFields`, the identity fields the incoming record
 * states, that none of `possibleMerges` differs on; none when there are no
 * possible merges to agree with.
 */
const sameIdentityFieldsOf = (
  statedIdentityFields: readonly string[],
  possibleMerges: readonly PossibleMerge[]
): readonly string[] => {
  if (possibleMerges.length === 0) return []
  const differing = differingFieldsOf(possibleMerges)
  return statedIdentityFields.filter((field) => !differing.includes(field))
}

export {
  possibleMergeInto,
  possibleMergesOfRecord,
  differingFieldsOf,
  differsOn,
  fieldsTakenInto,
  identifiersAddedBy,
  sameIdentityFieldsOf,
  takenAmong,
  takenShareOf,
}
export type { TakenShare }
