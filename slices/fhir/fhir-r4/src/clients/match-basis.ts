/**
 * A match's basis: the evidence a stored resource is taken to be a match of
 * a query on. Its grade is read off it ({@link gradeOf}), so a grade and its
 * reason never disagree. A rule reads the grade; the basis is for saying why,
 * and what a page says of it is the page's to word.
 *
 * @packageDocumentation
 */

import { Data, Match, Option } from 'effect'

import { HumanNameAgreement } from '../data-types/index.ts'
import * as EvidenceOfDifferentEntities from './evidence-of-different-entities.ts'
import * as MatchGrade from './match-grade.ts'

/**
 * Why a stored resource is a match of a query.
 *
 * @remarks
 * `ByIdentifier` (`gradeCandidatesByIdentifier`): the stored resource
 * answers to an identifier of the query, by carrying one or by sitting
 * under the id derived from one (`localResourceId`).
 * - `recordsWithIdentifier`: how many stored resources answer to the query's
 *   identifiers, this one among them, so at least 1. An entity has one record
 *   in the store, so with several the identifier alone does not say which of
 *   them it is. One there is evidence against still counts: a number two
 *   entities' records share is one a person looks at.
 *
 *   SKETCH (#1470). Between two resources of one batch
 *   (`gradeResourcesAgainstEachOther`) it is 1: a pair is graded alone.
 *   Several accounts of one person are expected there, and a third record
 *   with the number says nothing against the two.
 * - `nameAgreement`: what its names agree with the query's on; `None` when
 *   its type has no name-matching rule, the query carries no resource, or
 *   the names agree on nothing.
 * - `evidenceOfDifferentEntities`: what says the two are not of one entity
 *   (`EvidenceOfDifferentEntities.Type`), but for what
 *   `gradeOfPatientMatch` says; `None` when nothing else does. Everything
 *   that says so is {@link evidenceOfDifferentEntitiesOf}'s to give.
 * - `gradeOfPatientMatch`: for two records that each name a patient, how
 *   sure it is that the two patients are one (`gradeOfPatientMatchBetween`);
 *   `None` when that was not asked, or the stored record names no stored
 *   Patient matched to the query's patient. A grade that does not presume
 *   them one (`MatchGrade.isPresumedMatch`) says the two are records of
 *   different patients.
 *
 * `ByNameOnly` (`ResourceMatch.search`'s name stage): the stored resource
 * answers to no identifier of the query, and its names agree with the
 * query's on `nameAgreement`.
 *
 * SKETCH (#1470). `onePatientStatesNoWholeBirthDate`: the two are Patients
 * and one of them states no whole birth date, so nothing but their names
 * was compared. `false` for two Patients born on the same day, and for a
 * type whose rule compares no birth date. Such a match is graded `possible`
 * whatever the names agree on ({@link gradeOf}): a name alone is offered,
 * and never presumed (`MatchGrade.isPresumedMatch`). Read by the grade and
 * by the page's wording, and by nothing else.
 */
type Type = Data.TaggedEnum<{
  ByIdentifier: {
    readonly recordsWithIdentifier: number
    readonly nameAgreement: Option.Option<HumanNameAgreement.Type>
    readonly evidenceOfDifferentEntities: Option.Option<EvidenceOfDifferentEntities.Type>
    readonly gradeOfPatientMatch: Option.Option<MatchGrade.Type>
  }
  ByNameOnly: {
    readonly nameAgreement: HumanNameAgreement.Type
    // SKETCH (#1470)
    readonly onePatientStatesNoWholeBirthDate: boolean
  }
}>

const { ByIdentifier, ByNameOnly, $is, $match } = Data.taggedEnum<Type>()

// SKETCH (#1470). No other line of this file changes. A match by identifier
// between two with no name in common is `possible` by rule 1 of
// `gradeBeforePatientIsCompared`, since that is evidence
// (`EvidenceOfDifferentEntities.NoNameInCommon`). A match by name only is
// `possible` when `onePatientStatesNoWholeBirthDate`, else what
// `gradeOfNameAgreement` gives, as today.

/** The grade names agreeing on `nameAgreement` give when no identifier settles it: `probable` for family and given names, else `possible`. */
const gradeOfNameAgreement: (nameAgreement: HumanNameAgreement.Type) => MatchGrade.Type =
  HumanNameAgreement.$match({
    FamilyAndGiven: (): MatchGrade.Type => 'probable',
    FamilyOnly: (): MatchGrade.Type => 'possible',
    GivenOnly: (): MatchGrade.Type => 'possible',
  })

/**
 * `OfDifferentPatients` when `gradeOfPatientMatch` does not presume the two
 * patients one (`MatchGrade.isPresumedMatch`); `None` when it does, and
 * when no patients were compared.
 */
const evidenceOfDifferentPatientsIn = (
  gradeOfPatientMatch: Option.Option<MatchGrade.Type>
): Option.Option<EvidenceOfDifferentEntities.Type> =>
  gradeOfPatientMatch.pipe(
    Option.filter((grade) => !MatchGrade.isPresumedMatch(grade)),
    Option.as(EvidenceOfDifferentEntities.OfDifferentPatients())
  )

/**
 * What says the stored resource of a match on `basis` and the query's are
 * different entities; `None` when nothing does, and for a match by name
 * only. For a match by identifier it is its `evidenceOfDifferentEntities`,
 * else what its `gradeOfPatientMatch` says
 * ({@link evidenceOfDifferentPatientsIn}).
 */
const evidenceOfDifferentEntitiesOf: (
  basis: Type
) => Option.Option<EvidenceOfDifferentEntities.Type> = $match({
  ByIdentifier: ({ evidenceOfDifferentEntities, gradeOfPatientMatch }) =>
    evidenceOfDifferentEntities.pipe(
      Option.orElse(() => evidenceOfDifferentPatientsIn(gradeOfPatientMatch))
    ),
  ByNameOnly: () => Option.none(),
})

/**
 * The grade a match by identifier takes before its patient is compared, by
 * the first of these that holds:
 *
 * 1. There is evidence the two are different entities
 *    ({@link evidenceOfDifferentEntitiesOf}): `possible`.
 * 2. It is the only stored resource that answers to the query's identifiers:
 *    `certain`, whatever the names say.
 * 3. Its names agree with the query's on something: what that agreement
 *    gives ({@link gradeOfNameAgreement}), `probable` for family and given
 *    names.
 * 4. Else `possible`: one of several that answer to the identifiers, its
 *    names agreeing on nothing.
 */
const gradeBeforePatientIsCompared = (
  matchWithIdentifierBasis: Data.TaggedEnum.Value<Type, 'ByIdentifier'>
): MatchGrade.Type =>
  Match.value({
    evidenceOfDifferentEntities: evidenceOfDifferentEntitiesOf(matchWithIdentifierBasis),
    recordsWithIdentifier: matchWithIdentifierBasis.recordsWithIdentifier,
    nameAgreement: matchWithIdentifierBasis.nameAgreement,
  }).pipe(
    Match.when({ evidenceOfDifferentEntities: Option.isSome }, (): MatchGrade.Type => 'possible'),
    Match.when({ recordsWithIdentifier: 1 }, (): MatchGrade.Type => 'certain'),
    Match.when({ nameAgreement: Option.isSome }, ({ nameAgreement }) =>
      gradeOfNameAgreement(nameAgreement.value)
    ),
    Match.orElse((): MatchGrade.Type => 'possible')
  )

/**
 * The grade a match on `basis` takes, as FHIR's `$match` grades a candidate
 * (`MatchGrade.Type`).
 *
 * A match by identifier: its grade before its patient is compared
 * ({@link gradeBeforePatientIsCompared}), and, for a record that names a
 * patient, no better than the grade of the match between the two patients
 * (`gradeOfPatientMatch`): a record is never more surely one entity's than
 * its patient is.
 *
 * A match by name only: `probable` when the family and given names agree,
 * else `possible`.
 */
const gradeOf: (basis: Type) => MatchGrade.Type = $match({
  ByIdentifier: (matchWithIdentifierBasis) => {
    const gradeBeforePatient = gradeBeforePatientIsCompared(matchWithIdentifierBasis)
    return matchWithIdentifierBasis.gradeOfPatientMatch.pipe(
      Option.map((gradeOfPatientMatch) =>
        MatchGrade.worseOf(gradeBeforePatient, gradeOfPatientMatch)
      ),
      Option.getOrElse(() => gradeBeforePatient)
    )
  },
  ByNameOnly: ({ nameAgreement }) => gradeOfNameAgreement(nameAgreement),
})

export { $is, $match, ByIdentifier, ByNameOnly, evidenceOfDifferentEntitiesOf, gradeOf }
export type { Type }
