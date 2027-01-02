/**
 * What the names of two records agree on, by a rule their resource type
 * gives for comparing two names (`Patient.nameAgreementBetween`,
 * `Practitioner.nameAgreementBetween`).
 *
 * @packageDocumentation
 */
import { Array as Arr, Data, Option, Order } from 'effect'

import { type Comparable, comparablesOf, type Named } from './human-name-comparable.ts'

/**
 * What a query's name and a stored name agree on.
 *
 * @remarks
 * - `FamilyAndGiven`: the family names are equal and the stored name has
 *   every given name the query's has.
 * - `FamilyAndGivenUndated`: as `FamilyAndGiven`, of two people of whom
 *   either states no birth date, by a type's rule that compares birth dates:
 *   nothing but their names says they are one. A rule for two names gives it
 *   to none; a rule for two resources does.
 * - `FamilyOnly`: the family names are equal, or by a Practitioner's rule
 *   share a word, and the given names are not so covered.
 * - `GivenOnly`: the family names differ and a given name is shared.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FamilyAndGiven: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FamilyAndGivenUndated: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FamilyOnly: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  GivenOnly: Record<never, never>
}>

const { FamilyAndGiven, FamilyAndGivenUndated, FamilyOnly, GivenOnly, $is, $match } =
  Data.taggedEnum<Type>()

const RANK: { readonly [Tag in Type['_tag']]: number } = {
  FamilyAndGiven: 0,
  FamilyAndGivenUndated: 1,
  FamilyOnly: 2,
  GivenOnly: 3,
}

/** Name agreements, the one that says most first: family and given names, those with no birth date to compare, the family name only, a given name only. */
const mostAgreementFirst: Order.Order<Type> = Order.mapInput(
  Order.number,
  ({ _tag }: Type) => RANK[_tag]
)

/** What two comparable names agree on by one resource type's rule; `None` when they agree on nothing. */
type AgreementOfNames = (queryName: Comparable, storedName: Comparable) => Option.Option<Type>

/** The most of `agreements` ({@link mostAgreementFirst}); `None` when there is none. */
const mostAgreementOf = (agreements: readonly Type[]): Option.Option<Type> =>
  Arr.match(agreements, {
    onEmpty: () => Option.none(),
    onNonEmpty: (some) => Option.some(Arr.min(some, mostAgreementFirst)),
  })

/**
 * The most any name of `queryNames` agrees with any of `storedNames` on by
 * `agreementOfNames` ({@link mostAgreementFirst}); `None` when no two agree
 * on anything.
 *
 * @remarks
 * Names compare as `HumanName.comparableOf` reads them. The comparison is
 * exact once normalised: no phonetic or fuzzy matching.
 */
const mostBetween = (
  queryNames: readonly Named[],
  storedNames: readonly Named[],
  agreementOfNames: AgreementOfNames
): Option.Option<Type> => {
  const comparableStoredNames = comparablesOf(storedNames)
  const agreements = comparablesOf(queryNames).flatMap((queryName) =>
    Arr.filterMap(comparableStoredNames, (storedName) => agreementOfNames(queryName, storedName))
  )
  return mostAgreementOf(agreements)
}

export {
  $is,
  $match,
  FamilyAndGiven,
  FamilyAndGivenUndated,
  FamilyOnly,
  GivenOnly,
  mostAgreementFirst,
  mostAgreementOf,
  mostBetween,
}
export type { AgreementOfNames, Type }
