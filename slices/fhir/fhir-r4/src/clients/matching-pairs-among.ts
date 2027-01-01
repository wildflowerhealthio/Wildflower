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

/** A value that holds a FHIR resource, whatever else it holds: what {@link matchingPairsAmong} asks of the items of a batch. */
interface HoldsResource {
  readonly resource: FhirResource
}

/**
 * Two items of a batch whose resources are a match of each other, in the
 * batch's order, and the basis they are one on, the same whichever is read
 * first. Its grade is `MatchBasis.gradeOf`'s to say.
 */
interface MatchingPair<T> {
  readonly pair: readonly [T, T]
  readonly basis: MatchBasis.Type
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

/** An item of a batch, beside what it is compared with the others by. */
interface BatchMember<T extends HoldsResource> {
  readonly item: T
  /** Where the item is in the batch. */
  readonly position: number
  /** The search tokens of the qualified identifiers its resource carries. */
  readonly identifierTokens: readonly string[]
  /** None for a resource of a type not matched by name, which is compared with no other. */
  readonly comparisonKeys: readonly ComparisonKey[]
}

/** The members of the batch `items`, in its order. */
const batchMembersOf = <T extends HoldsResource>(items: readonly T[]): readonly BatchMember<T>[] =>
  items.map((item, position) => {
    const { resource } = item
    const { resourceType } = resource
    const identifierTokens = MatchQuery.qualifiedIdentifiersOf(resource).map(
      TokenSearchParam.fromQualifiedIdentifier
    )
    const comparisonKeyTexts = HumanNameMatching.isMatchedResourceType(resourceType)
      ? [...identifierTokens, ...HumanNameMatching.comparisonKeysOf(resource)]
      : []
    return {
      item,
      position,
      identifierTokens,
      comparisonKeys: comparisonKeyTexts.map((text) => ({ resourceType, text })),
    }
  })

/** The members of a batch under each comparison key they have. */
type MembersByComparisonKey<T extends HoldsResource> = TextKeyedMap.Type<
  ComparisonKey,
  Array.NonEmptyReadonlyArray<BatchMember<T>>
>

/** `members` under each comparison key they have. */
const membersByComparisonKeyOf = <T extends HoldsResource>(
  members: readonly BatchMember<T>[]
): MembersByComparisonKey<T> =>
  TextKeyedMap.fromGroupedEntries({
    textOf: comparisonKeyTextOf,
    entries: members.flatMap((member) =>
      member.comparisonKeys.map((comparisonKey) => [comparisonKey, member] as const)
    ),
  })

/**
 * The members worth comparing with `member`: those after it in the batch
 * that share a comparison key with it, each once, in the batch's order. Only
 * those after it, so that each two are compared once.
 */
const laterMembersSharingKeyWith = <T extends HoldsResource>(
  membersByComparisonKey: MembersByComparisonKey<T>,
  member: BatchMember<T>
): readonly BatchMember<T>[] =>
  pipe(
    member.comparisonKeys.flatMap((comparisonKey) =>
      TextKeyedMap.listAt(membersByComparisonKey, comparisonKey)
    ),
    Array.filter(({ position }) => position > member.position),
    Array.dedupeWith((one, other) => one.position === other.position),
    Array.sortWith(({ position }) => position, Order.number)
  )

/** The basis the resources of `first` and `second` are a match of each other on ({@link matchingPairsAmong}); `None` when they are none. */
const basisBetween = <T extends HoldsResource>(
  first: BatchMember<T>,
  second: BatchMember<T>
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
 * (`HumanNameMatching.agreementEitherWay`). No other type is compared. The
 * pairs hold the items themselves, so a caller looks nothing up and needs no
 * ids.
 *
 * @remarks
 * Only items that share a comparison key ({@link ComparisonKey}) are
 * compared, so the cost grows with how many people share one and not with
 * every pair of the batch.
 */
const matchingPairsAmong = <T extends HoldsResource>(
  items: readonly T[]
): readonly MatchingPair<T>[] => {
  const members = batchMembersOf(items)
  const membersByComparisonKey = membersByComparisonKeyOf(members)
  return members.flatMap((first) =>
    Array.filterMap(laterMembersSharingKeyWith(membersByComparisonKey, first), (second) =>
      Option.map(basisBetween(first, second), (basis): MatchingPair<T> => ({
        pair: [first.item, second.item],
        basis,
      }))
    )
  )
}

export { matchingPairsAmong }
export type { MatchingPair }
