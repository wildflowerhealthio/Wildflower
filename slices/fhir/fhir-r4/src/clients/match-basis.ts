/**
 * A match's basis: the evidence a stored resource is taken to be a match of
 * a query on. Its grade is read off it ({@link gradeOf}), so a grade and its
 * reason never disagree. A rule reads the grade; the basis is for saying why,
 * and what a page says of it is the page's to word.
 *
 * @packageDocumentation
 */

import { Data, Option } from 'effect'

import { HumanNameAgreement } from '../data-types/index.ts'
import * as MatchGrade from './match-grade.ts'

/**
 * What says a stored resource and a query's resource that share an
 * identifier are not of one entity. Sources reuse numbers, so an identifier
 * in common does not make two people, or two people's records, one.
 *
 * @remarks
 * - `BornOnDifferentDays`: they are Patients who each state a birth date,
 *   and the dates differ (`Patient.areBornOnDifferentDays`).
 * - `OfDifferentPatients`: they are records of different patients
 *   (`areRecordsOfDifferentPatients`).
 */
type EvidenceOfDifferentEntities = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  BornOnDifferentDays: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OfDifferentPatients: Record<never, never>
}>

const {
  BornOnDifferentDays,
  OfDifferentPatients,
  $is: isEvidenceOfDifferentEntities,
  $match: matchEvidenceOfDifferentEntities,
} = Data.taggedEnum<EvidenceOfDifferentEntities>()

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
 * - `nameAgreement`: what its names agree with the query's on; `None` when
 *   its type has no name-matching rule, the query carries no resource, or
 *   the names agree on nothing.
 * - `evidenceOfDifferentEntities`: what says the two are not of one entity;
 *   `None` when nothing does.
 * - `gradeOfPatientMatch`: for two records that each name a patient, how
 *   sure it is that the two patients are one (`gradeOfPatientMatchBetween`);
 *   `None` when that was not asked, or the stored record names no stored
 *   Patient matched to the query's patient.
 *
 * `ByNameOnly` (`ResourceMatch.search`'s name stage): the stored resource
 * answers to no identifier of the query, and its names agree with the
 * query's on `nameAgreement`.
 */
type Type = Data.TaggedEnum<{
  ByIdentifier: {
    readonly recordsWithIdentifier: number
    readonly nameAgreement: Option.Option<HumanNameAgreement.Type>
    readonly evidenceOfDifferentEntities: Option.Option<EvidenceOfDifferentEntities>
    readonly gradeOfPatientMatch: Option.Option<MatchGrade.Type>
  }
  ByNameOnly: { readonly nameAgreement: HumanNameAgreement.Type }
}>

const { ByIdentifier, ByNameOnly, $is, $match } = Data.taggedEnum<Type>()

/** The grade names agreeing on `nameAgreement` give when no identifier settles it: `probable` for family and given names, else `possible`. */
const gradeOfNameAgreement: (nameAgreement: HumanNameAgreement.Type) => MatchGrade.Type =
  HumanNameAgreement.$match({
    FamilyAndGiven: (): MatchGrade.Type => 'probable',
    FamilyOnly: (): MatchGrade.Type => 'possible',
    GivenOnly: (): MatchGrade.Type => 'possible',
  })

/**
 * The grade a match on `basis` takes, as FHIR's `$match` grades a candidate
 * (`MatchGrade.Type`).
 *
 * A match by identifier, by the first of these that holds:
 *
 * 1. There is evidence the two are different entities: `possible`.
 * 2. It is the only stored resource that answers to the query's identifiers:
 *    `certain`, whatever the names say.
 * 3. The family and given names agree: `probable`.
 * 4. Else `possible`: one of several that answer to the identifiers with no
 *    such agreement.
 *
 * Then, for a record that names a patient, no better than the grade of the
 * match between the two patients (`gradeOfPatientMatch`): a record is never
 * more surely one entity's than its patient is.
 *
 * A match by name only: `probable` when the family and given names agree,
 * else `possible`.
 */
const gradeOf: (basis: Type) => MatchGrade.Type = $match({
  ByIdentifier: ({
    evidenceOfDifferentEntities,
    recordsWithIdentifier,
    nameAgreement,
    gradeOfPatientMatch,
  }) => {
    if (Option.isSome(evidenceOfDifferentEntities)) return 'possible'
    const gradeByIdentifierAndName: MatchGrade.Type =
      recordsWithIdentifier === 1
        ? 'certain'
        : Option.match(nameAgreement, {
            onNone: (): MatchGrade.Type => 'possible',
            onSome: gradeOfNameAgreement,
          })
    return Option.match(gradeOfPatientMatch, {
      onNone: () => gradeByIdentifierAndName,
      onSome: (patientGrade) => MatchGrade.worseOf(gradeByIdentifierAndName, patientGrade),
    })
  },
  ByNameOnly: ({ nameAgreement }) => gradeOfNameAgreement(nameAgreement),
})

/** What says the stored resource of a match on `basis` and the query's are different entities; `None` when nothing does, and for a match by name only. */
const evidenceOfDifferentEntitiesOf: (basis: Type) => Option.Option<EvidenceOfDifferentEntities> =
  $match({
    ByIdentifier: ({ evidenceOfDifferentEntities }) => evidenceOfDifferentEntities,
    ByNameOnly: () => Option.none(),
  })

export {
  $is,
  $match,
  BornOnDifferentDays,
  ByIdentifier,
  ByNameOnly,
  evidenceOfDifferentEntitiesOf,
  gradeOf,
  isEvidenceOfDifferentEntities,
  matchEvidenceOfDifferentEntities,
  OfDifferentPatients,
}
export type { EvidenceOfDifferentEntities, Type }
