/**
 * A match's basis: what a stored resource is taken to be a match of a query
 * on, one named case per finding. Its grade is read off it ({@link gradeOf}),
 * so a grade and its reason never disagree, and what a page says of a case
 * is the page's to word.
 *
 * @packageDocumentation
 */

import { Data } from 'effect'

import type * as MatchGrade from './match-grade.ts'

/**
 * Why a stored resource is a match of a query.
 *
 * @remarks
 * Found by identifier (`gradeExactMatches`), the stored resource answers to
 * an identifier of the query: it carries one, or it sits under the id
 * derived from one (`localResourceId`) and no longer carries it.
 * - `IdentifierCarriedByOneRecord`: it carries one, it is the only stored
 *   resource that answers to the query's identifiers, and nothing tells the
 *   two apart.
 * - `IdentifierCarriedBySeveralRecords`: it carries one, and other stored
 *   resources answer to the query's identifiers too. An entity has one
 *   record in the store, and the store cannot say which of them it is.
 * - `StoredUnderIdDerivedFromIdentifier`: it sits under the derived id
 *   without carrying an identifier of the query, it is the only stored
 *   resource that answers to them, and nothing tells the two apart.
 * - `StoredUnderIdDerivedFromIdentifierAmongSeveralRecords`: it sits under
 *   the derived id without carrying one, and other stored resources answer
 *   to the query's identifiers too.
 * - `IdentifierSharedByPatientsBornOnDifferentDays`: however it answers,
 *   the two are Patients who each state a birth date, and the dates differ.
 * - `IdentifierSharedByRecordsOfDifferentPatients`: however it answers, the
 *   two are records of different patients (`areRecordsOfDifferentPatients`).
 *
 * Sources reuse numbers, so an identifier in common does not make two
 * people, or two people's records, one.
 *
 * Found by name (`MatchGrade.patientBasisOf`,
 * `MatchGrade.practitionerBasisOf`):
 * - `FamilyAndGivenNamesAgree`: the family names are equal and the stored
 *   name has every given name the query's has.
 * - `OnlyFamilyNameAgrees`: the family names are equal and the given names
 *   are not so covered.
 * - `OnlyGivenNameAgrees`: the family names differ and a given name is
 *   shared.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IdentifierCarriedByOneRecord: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IdentifierCarriedBySeveralRecords: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  StoredUnderIdDerivedFromIdentifier: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  StoredUnderIdDerivedFromIdentifierAmongSeveralRecords: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IdentifierSharedByPatientsBornOnDifferentDays: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IdentifierSharedByRecordsOfDifferentPatients: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FamilyAndGivenNamesAgree: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OnlyFamilyNameAgrees: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OnlyGivenNameAgrees: Record<never, never>
}>

const {
  IdentifierCarriedByOneRecord,
  IdentifierCarriedBySeveralRecords,
  StoredUnderIdDerivedFromIdentifier,
  StoredUnderIdDerivedFromIdentifierAmongSeveralRecords,
  IdentifierSharedByPatientsBornOnDifferentDays,
  IdentifierSharedByRecordsOfDifferentPatients,
  FamilyAndGivenNamesAgree,
  OnlyFamilyNameAgrees,
  OnlyGivenNameAgrees,
  $is,
} = Data.taggedEnum<Type>()

/** The grade each basis gives, by its tag. */
const GRADES: Readonly<Record<Type['_tag'], MatchGrade.Type>> = {
  IdentifierCarriedByOneRecord: 'certain',
  IdentifierCarriedBySeveralRecords: 'probable',
  StoredUnderIdDerivedFromIdentifier: 'certain',
  StoredUnderIdDerivedFromIdentifierAmongSeveralRecords: 'probable',
  IdentifierSharedByPatientsBornOnDifferentDays: 'possible',
  IdentifierSharedByRecordsOfDifferentPatients: 'possible',
  FamilyAndGivenNamesAgree: 'probable',
  OnlyFamilyNameAgrees: 'possible',
  OnlyGivenNameAgrees: 'possible',
}

/** The grade a match on `basis` takes, as FHIR's `$match` grades a candidate (`MatchGrade.Type`). */
const gradeOf = (basis: Type): MatchGrade.Type => GRADES[basis._tag]

export {
  $is,
  FamilyAndGivenNamesAgree,
  gradeOf,
  IdentifierCarriedByOneRecord,
  IdentifierCarriedBySeveralRecords,
  IdentifierSharedByPatientsBornOnDifferentDays,
  IdentifierSharedByRecordsOfDifferentPatients,
  OnlyFamilyNameAgrees,
  OnlyGivenNameAgrees,
  StoredUnderIdDerivedFromIdentifier,
  StoredUnderIdDerivedFromIdentifierAmongSeveralRecords,
}
export type { Type }
