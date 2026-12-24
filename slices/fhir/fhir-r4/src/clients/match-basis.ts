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
 * Found by identifier (`gradeExactMatches`), the stored
 * resource carries an identifier of the query:
 * - `IdentifierCarriedByOneRecord`: it is the only stored resource that
 *   does, and nothing tells the two apart.
 * - `IdentifierCarriedBySeveralRecords`: other stored resources carry the
 *   query's identifiers too. An entity has one record in the store, and the
 *   store cannot say which of them it is.
 * - `IdentifierSharedByPatientsBornOnDifferentDays`: the two are Patients
 *   who each state a birth date, and the dates differ.
 * - `IdentifierSharedByRecordsOfDifferentPatients`: the two are records of
 *   different patients (`areRecordsOfDifferentPatients`).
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
}
export type { Type }
