/**
 * Matching pairs among: the resources of one batch graded against each
 * other, on the bases a resource is graded against the store's on
 * (`grade-candidates.ts`).
 *
 * @packageDocumentation
 */
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array, Option, Order, pipe } from 'effect'

import type { FhirResource } from '../resources/fhir-resource.ts'
import * as TokenSearchParam from '../resources/search/token-search-param.ts'
import * as EvidenceOfDifferentEntities from './evidence-of-different-entities.ts'
import * as HumanNameMatching from './human-name-matching.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchQuery from './match-query.ts'

/**
 * Two of a list of items whose resources are a match of each other, in the
 * list's order, and the basis they are one on, the same whichever is read
 * first. Its grade is `MatchBasis.gradeOf`'s to say.
 */
interface MatchingPair<T> {
  readonly pair: readonly [T, T]
  readonly basis: MatchBasis.Type
}

/** A resource of a batch, beside the search tokens of the qualified identifiers it carries. */
interface ResourceWithTokens {
  readonly resource: FhirResource
  readonly identifierTokens: readonly string[]
}

/** `resource` beside the search tokens of its qualified identifiers. */
const withTokensOf = (resource: FhirResource): ResourceWithTokens => ({
  resource,
  identifierTokens: MatchQuery.qualifiedIdentifiersOf(resource).map(
    TokenSearchParam.fromQualifiedIdentifier
  ),
})

/** The basis `first` and `second`, two resources of one batch, are a match of each other on ({@link matchingPairsAmong}); `None` when they are none. */
const basisBetween = (
  { resource: first, identifierTokens: firstTokens }: ResourceWithTokens,
  { resource: second, identifierTokens: secondTokens }: ResourceWithTokens
): Option.Option<MatchBasis.Type> => {
  const nameAgreement = HumanNameMatching.mostAgreementBetween(first, second)
  return Array.isEmptyReadonlyArray(Array.intersection(firstTokens, secondTokens))
    ? Option.map(nameAgreement, (agreement) => MatchBasis.ByNameOnly({ nameAgreement: agreement }))
    : Option.some(
        MatchBasis.ByIdentifier({
          recordsWithIdentifier: 1,
          nameAgreement,
          evidenceOfDifferentEntities: EvidenceOfDifferentEntities.betweenResources(first, second),
          gradeOfPatientMatch: Option.none(),
        })
      )
}

/**
 * What two resources of one batch have to share one of to be a match, of one
 * resource type: the token of an identifier, or a key their type's names are
 * compared under (`HumanNameMatching.comparisonKeysOf`).
 */
interface ComparisonKey {
  readonly resourceType: FhirResource['resourceType']
  readonly text: string
}

/** The text a comparison key is held under, which no other key gives. */
const comparisonKeyTextOf = ({ resourceType, text }: ComparisonKey): string =>
  JSON.stringify([resourceType, text])

/** The comparison keys of a resource; none for a type not matched by name, which {@link matchingPairsAmong} does not compare. */
const comparisonKeysOf = ({
  resource,
  identifierTokens,
}: ResourceWithTokens): readonly ComparisonKey[] => {
  const { resourceType } = resource
  return HumanNameMatching.isMatchedResourceType(resourceType)
    ? [...identifierTokens, ...HumanNameMatching.comparisonKeysOf(resource)].map((text) => ({
        resourceType,
        text,
      }))
    : []
}

/**
 * Each two of `items` whose resources are a match of each other, once: the
 * resources of one batch compared with each other as each is with the
 * store's. They come in the order of `items`, by the first of the two and
 * then by the second.
 *
 * Two Patients, or two Practitioners, are a match when:
 *
 * - they share a qualified identifier (`MatchBasis.ByIdentifier`), held with
 *   what their names agree on, what says they are different entities
 *   (`EvidenceOfDifferentEntities.betweenResources`), no patient compared
 *   and `recordsWithIdentifier` 1: the pair is graded alone, since several
 *   accounts of one person are expected in a batch;
 * - else their names agree on something by their type's rule
 *   (`MatchBasis.ByNameOnly`).
 *
 * What their names agree on is the most either way round gives
 * (`HumanNameMatching.mostAgreementBetween`). No other type is compared.
 *
 * @param resourceOf - An item's resource. The pairs hold the items
 *   themselves, so a caller looks nothing up and needs no ids
 *
 * @remarks
 * Only items that share a comparison key ({@link ComparisonKey}) are
 * compared, so the cost grows with how many people share one and not with
 * every pair of the batch.
 */
const matchingPairsAmong = <T>(
  items: readonly T[],
  resourceOf: (item: T) => FhirResource
): readonly MatchingPair<T>[] => {
  const compared = items.map((item, position) => {
    const withTokens = withTokensOf(resourceOf(item))
    return { item, position, withTokens, comparisonKeys: comparisonKeysOf(withTokens) }
  })
  type Compared = (typeof compared)[number]
  const comparedByKey = TextKeyedMap.fromGroupedEntries({
    textOf: comparisonKeyTextOf,
    entries: compared.flatMap((each) =>
      each.comparisonKeys.map((comparisonKey) => [comparisonKey, each] as const)
    ),
  })
  /** The items after `first` that share a comparison key with it, each once, in the order of `items`. */
  const laterSharingKeyWith = (first: Compared): readonly Compared[] =>
    pipe(
      first.comparisonKeys.flatMap((comparisonKey) =>
        TextKeyedMap.listAt(comparedByKey, comparisonKey)
      ),
      Array.filter(({ position }) => position > first.position),
      Array.dedupeWith((one, other) => one.position === other.position),
      Array.sortWith(({ position }) => position, Order.number)
    )
  return compared.flatMap((first) =>
    Array.filterMap(laterSharingKeyWith(first), (second) =>
      Option.map(basisBetween(first.withTokens, second.withTokens), (basis): MatchingPair<T> => ({
        pair: [first.item, second.item],
        basis,
      }))
    )
  )
}

export { matchingPairsAmong }
export type { MatchingPair }
