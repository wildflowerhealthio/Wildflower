/**
 * Evidence of different entities: what says a stored resource and a
 * query's resource that share an identifier are not of one entity. Sources
 * reuse numbers, so an identifier in common does not make two people, or
 * two people's records, one.
 *
 * @packageDocumentation
 */
import { Data, Option } from 'effect'

import type { FhirResource } from '../resources/fhir-resource.ts'
import * as Patient from '../resources/patient/patient.ts'

/**
 * What says two resources that share an identifier are different entities.
 *
 * @remarks
 * - `BornOnDifferentDays`: they are Patients who each state a birth date,
 *   and the dates differ (`Patient.areBornOnDifferentDays`).
 * - `OfDifferentPatients`: they are records of different patients
 *   (`MatchBasis.evidenceOfDifferentEntitiesOf`).
 *
 * SKETCH (#1470). The three cases, each named for what the two records say
 * that cannot both be true of one entity. A fact one of them leaves out is
 * never at odds.
 * - `BirthDatesAtOdds` (was `BornOnDifferentDays`): as it is.
 * - `NamesAtOdds`, new: no name of one could be the other's
 *   (`HumanNameMatching.areNamesAtOdds`). Found by {@link betweenResources},
 *   so the grade, the name stage and the combine dialog's warning read it
 *   with no line of their own.
 * - `PatientsAtOdds` (was `OfDifferentPatients`): the patients the two name
 *   are evidently two people. Not when it is only not known whose record it
 *   is, which is no evidence: the grade is `possible` all the same, and the
 *   page says its patient is not a certain match, as it already does for a
 *   `probable` one. `MatchBasis` then derives no evidence from a grade, and
 *   `evidenceOfDifferentPatientsIn` goes.
 */
type Type = Data.TaggedEnum<{
  // SKETCH (#1470)
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesAtOdds: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  BirthDatesAtOdds: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  PatientsAtOdds: Record<never, never>
}>

const { BornOnDifferentDays, OfDifferentPatients, $is, $match } = Data.taggedEnum<Type>()

/**
 * What `queryResource` and `stored` say of themselves that makes them
 * different entities: `BornOnDifferentDays` for two Patients born on
 * different days (`Patient.areBornOnDifferentDays`), else `None`. Evidence
 * that takes more than the two resources to find (`OfDifferentPatients`)
 * is not found here.
 */
const betweenResources = (queryResource: FhirResource, stored: FhirResource): Option.Option<Type> =>
  queryResource.resourceType === 'Patient' &&
  stored.resourceType === 'Patient' &&
  Patient.areBornOnDifferentDays(queryResource, stored)
    ? Option.some(BornOnDifferentDays())
    : Option.none()

export { $is, $match, betweenResources, BornOnDifferentDays, OfDifferentPatients }
export type { Type }
