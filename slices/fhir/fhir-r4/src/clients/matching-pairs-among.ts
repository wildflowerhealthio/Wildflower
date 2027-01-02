/**
 * Matching pairs among: resources not yet stored graded against each other,
 * on the bases a resource is graded against the store's on
 * (`grade-candidates.ts`). As there, a resource's candidates are those found
 * worth comparing with it, and a match is a candidate once graded; here they
 * are found in the list given, not by a search.
 *
 * @packageDocumentation
 */
import { dedupeInOrderBy, TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array, Option, Order, pipe } from 'effect'

import type { FhirResource } from '../resources/fhir-resource.ts'
import * as TokenSearchParam from '../resources/search/token-search-param.ts'
import * as EvidenceOfDifferentEntities from './evidence-of-different-entities.ts'
import * as HumanNameMatching from './human-name-matching.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchQuery from './match-query.ts'

/** A value that holds a FHIR resource, whatever else it holds: what {@link matchingPairsAmong} asks of its items. */
interface HoldsResource {
  readonly resource: FhirResource
}

/**
 * Two items of a list whose resources are a match of each other, in the
 * list's order, and the basis they are one on, the same whichever is read
 * first. Its grade is `MatchBasis.gradeOf`'s to say.
 */
interface MatchingPair<T> {
  readonly pair: readonly [T, T]
  readonly basis: MatchBasis.Type
}

/**
 * A key a resource's candidates are looked up by: a resource type, and one
 * detail of the resource as text. The detail is the search token of an
 * identifier, or one its type's name-matching rule gives
 * (`HumanNameMatching.candidateLookupKeysOf`): a family name, a Patient's
 * birth date. Two resources that share a key are candidates of each other,
 * and may still be no match; two that share none are no match.
 */
interface CandidateLookupKey {
  readonly resourceType: FhirResource['resourceType']
  readonly text: string
}

/** The text a candidate lookup key is held under, which no other key gives. */
const candidateLookupKeyTextOf = ({ resourceType, text }: CandidateLookupKey): string =>
  JSON.stringify([resourceType, text])

/** An item of a list, beside the keys its candidates are looked up by. */
interface ItemWithCandidateLookupKeys<T extends HoldsResource> {
  readonly item: T
  /** Where the item is in the list. */
  readonly position: number
  /** The search tokens of the qualified identifiers its resource carries. */
  readonly identifierTokens: readonly string[]
  /** None for a resource of a type not matched by name, which has no candidates. */
  readonly candidateLookupKeys: readonly CandidateLookupKey[]
}

/** Each of `items` beside its candidate lookup keys, in their order. */
const withCandidateLookupKeys = <T extends HoldsResource>(
  items: readonly T[]
): readonly ItemWithCandidateLookupKeys<T>[] =>
  items.map((item, position) => {
    const { resource } = item
    const { resourceType } = resource
    const identifierTokens = MatchQuery.qualifiedIdentifiersOf(resource).map(
      TokenSearchParam.fromQualifiedIdentifier
    )
    const candidateLookupKeyTexts = HumanNameMatching.isMatchedResourceType(resourceType)
      ? [...identifierTokens, ...HumanNameMatching.candidateLookupKeysOf(resource)]
      : []
    return {
      item,
      position,
      identifierTokens,
      candidateLookupKeys: candidateLookupKeyTexts.map((text) => ({ resourceType, text })),
    }
  })

/** The items of a list under each candidate lookup key they have. */
type ItemsByCandidateLookupKey<T extends HoldsResource> = TextKeyedMap.Type<
  CandidateLookupKey,
  Array.NonEmptyReadonlyArray<ItemWithCandidateLookupKeys<T>>
>

/** `itemsWithKeys` under each candidate lookup key they have. */
const itemsByCandidateLookupKeyOf = <T extends HoldsResource>(
  itemsWithKeys: readonly ItemWithCandidateLookupKeys<T>[]
): ItemsByCandidateLookupKey<T> =>
  TextKeyedMap.fromGroupedEntries({
    textOf: candidateLookupKeyTextOf,
    entries: itemsWithKeys.flatMap((itemWithKeys) =>
      itemWithKeys.candidateLookupKeys.map(
        (candidateLookupKey) => [candidateLookupKey, itemWithKeys] as const
      )
    ),
  })

/**
 * The candidates of `itemWithKeys` among those after it in the list: each that
 * shares a candidate lookup key with it, once, in the list's order. Only
 * those after it, so that each two are compared once.
 */
const laterCandidatesFor = <T extends HoldsResource>(
  itemsByCandidateLookupKey: ItemsByCandidateLookupKey<T>,
  itemWithKeys: ItemWithCandidateLookupKeys<T>
): readonly ItemWithCandidateLookupKeys<T>[] =>
  pipe(
    itemWithKeys.candidateLookupKeys.flatMap((candidateLookupKey) =>
      TextKeyedMap.listAt(itemsByCandidateLookupKey, candidateLookupKey)
    ),
    Array.filter(({ position }) => position > itemWithKeys.position),
    (candidates) => dedupeInOrderBy(candidates, ({ position }) => position),
    Array.sortWith(({ position }) => position, Order.number)
  )

/** The basis the resources of `first` and `second` are a match of each other on ({@link matchingPairsAmong}); `None` when they are none. */
const basisBetween = <T extends HoldsResource>(
  first: ItemWithCandidateLookupKeys<T>,
  second: ItemWithCandidateLookupKeys<T>
): Option.Option<MatchBasis.Type> => {
  const { resource: firstResource } = first.item
  const { resource: secondResource } = second.item
  const nameAgreement = HumanNameMatching.agreementEitherWay(firstResource, secondResource)
  const sharedIdentifierTokens = Array.intersection(first.identifierTokens, second.identifierTokens)
  return Array.isEmptyReadonlyArray(sharedIdentifierTokens)
    ? Option.map(nameAgreement, (agreement) => MatchBasis.ByNameOnly({ nameAgreement: agreement }))
    : Option.some(
        MatchBasis.ByIdentifier({
          recordsWithIdentifier: 1,
          nameAgreement,
          evidenceOfDifferentEntities: EvidenceOfDifferentEntities.betweenResources(
            firstResource,
            secondResource
          ),
          gradeOfPatientMatch: Option.none(),
        })
      )
}

/**
 * Each two of `items` whose resources are a match of each other, once: the
 * resources compared with each other as each is with the store's. They come
 * in the order of `items`, by the first of the two and then by the second.
 *
 * Two Patients, or two Practitioners, are a match when:
 *
 * - they share a qualified identifier (`MatchBasis.ByIdentifier`), held with
 *   what their names agree on, what says they are different entities
 *   (`EvidenceOfDifferentEntities.betweenResources`), no patient compared
 *   and `recordsWithIdentifier` 1: the store should hold one record of a
 *   person, but these are not stored yet, and several sources may each have
 *   one of the same person, so a third with the identifier says nothing
 *   against the two;
 * - else their names agree on something by their type's rule
 *   (`MatchBasis.ByNameOnly`).
 *
 * What their names agree on is the most either way round gives
 * (`HumanNameMatching.agreementEitherWay`). No other type is compared. The
 * pairs hold the items themselves, so a caller looks nothing up and needs no
 * ids.
 *
 * @remarks
 * Only items that share a candidate lookup key ({@link CandidateLookupKey})
 * are compared, so the cost grows with how many people share one and not with
 * every pair of the list.
 */
const matchingPairsAmong = <T extends HoldsResource>(
  items: readonly T[]
): readonly MatchingPair<T>[] => {
  const itemsWithKeys = withCandidateLookupKeys(items)
  const itemsByCandidateLookupKey = itemsByCandidateLookupKeyOf(itemsWithKeys)
  return itemsWithKeys.flatMap((first) =>
    Array.filterMap(laterCandidatesFor(itemsByCandidateLookupKey, first), (second) =>
      Option.map(basisBetween(first, second), (basis): MatchingPair<T> => ({
        pair: [first.item, second.item],
        basis,
      }))
    )
  )
}

export { matchingPairsAmong }
export type { MatchingPair }
