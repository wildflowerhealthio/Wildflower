/**
 * A match's basis: the evidence a stored resource is taken to be a match of
 * a query on. Its grade is read off it ({@link gradeOf}), so a grade and its
 * reason never disagree. A rule reads the grade; the basis is for saying why,
 * and what a page says of it is the page's to word.
 *
 * @packageDocumentation
 */

import { Data, Option } from 'effect'

import type * as MatchGrade from './match-grade.ts'

/**
 * What the names of a query's resource and a stored resource agree on, by
 * their type's name-matching rule (`MatchGrade.nameAgreementOfPatients`,
 * `MatchGrade.nameAgreementOfPractitioners`):
 * - `family and given`: the family names are equal and the stored name has
 *   every given name the query's has.
 * - `family only`: the family names are equal and the given names are not so
 *   covered.
 * - `given only`: the family names differ and a given name is shared.
 */
type NameAgreement = 'family and given' | 'family only' | 'given only'

/**
 * How a stored resource answers to an identifier of a query: it carries one
 * (`carried`), or it sits under the id derived from one (`localResourceId`)
 * and no longer carries it (`under derived id`).
 */
type IdentifierHeld = 'carried' | 'under derived id'

/**
 * What says a stored resource and a query's resource that share an
 * identifier are not of one entity: they are Patients who each state a birth
 * date, and the dates differ (`birth date`), or they are records of
 * different patients (`patient`, `areRecordsOfDifferentPatients`). Sources
 * reuse numbers, so an identifier in common does not make two people, or two
 * people's records, one.
 */
type ToldApartBy = 'birth date' | 'patient'

/**
 * Why a stored resource is a match of a query.
 *
 * @remarks
 * `ByIdentifier` (`gradeCandidatesByIdentifier`): the stored resource answers to an
 * identifier of the query.
 * - `held`: how it answers.
 * - `recordsWithIdentifier`: how many stored resources answer to the query's
 *   identifiers, this one among them, so at least 1. An entity has one record
 *   in the store, so with several the identifier alone does not say which of
 *   them it is.
 * - `nameAgreement`: what its names agree with the query's on; `None` when
 *   its type has no name-matching rule, the query carries no resource, or
 *   the names agree on nothing.
 * - `toldApartBy`: what says the two are not of one entity; `None` when
 *   nothing does.
 *
 * `ByNameOnly` (`ResourceMatch.search`'s name stage): the stored resource
 * answers to no identifier of the query, and its names agree with the
 * query's on `nameAgreement`.
 */
type Type = Data.TaggedEnum<{
  ByIdentifier: {
    readonly held: IdentifierHeld
    readonly recordsWithIdentifier: number
    readonly nameAgreement: Option.Option<NameAgreement>
    readonly toldApartBy: Option.Option<ToldApartBy>
  }
  ByNameOnly: { readonly nameAgreement: NameAgreement }
}>

const { ByIdentifier, ByNameOnly, $is, $match } = Data.taggedEnum<Type>()

/** The grade names agreeing on `nameAgreement` give when no identifier settles it: `probable` for family and given names, else `possible`. */
const gradeOfNameAgreement = (nameAgreement: NameAgreement): MatchGrade.Type =>
  nameAgreement === 'family and given' ? 'probable' : 'possible'

/**
 * The grade a match on `basis` takes, as FHIR's `$match` grades a candidate
 * (`MatchGrade.Type`), by the first of these that holds:
 *
 * 1. Something tells the two apart: `possible`.
 * 2. It is the only stored resource that answers to the query's identifiers:
 *    `certain`, whatever the names say.
 * 3. The family and given names agree: `probable`.
 * 4. Else `possible`: one of several that answer to the identifiers with no
 *    such agreement, or found by name on less.
 */
const gradeOf: (basis: Type) => MatchGrade.Type = $match({
  ByIdentifier: ({ toldApartBy, recordsWithIdentifier, nameAgreement }) => {
    if (Option.isSome(toldApartBy)) return 'possible'
    if (recordsWithIdentifier === 1) return 'certain'
    return Option.match(nameAgreement, {
      onNone: (): MatchGrade.Type => 'possible',
      onSome: gradeOfNameAgreement,
    })
  },
  ByNameOnly: ({ nameAgreement }) => gradeOfNameAgreement(nameAgreement),
})

/** What tells the stored resource of a match on `basis` apart from the query's; `None` when nothing does, and for a match by name only. */
const toldApartByOf: (basis: Type) => Option.Option<ToldApartBy> = $match({
  ByIdentifier: ({ toldApartBy }) => toldApartBy,
  ByNameOnly: () => Option.none(),
})

export { $is, $match, ByIdentifier, ByNameOnly, gradeOf, toldApartByOf }
export type { IdentifierHeld, NameAgreement, ToldApartBy, Type }
