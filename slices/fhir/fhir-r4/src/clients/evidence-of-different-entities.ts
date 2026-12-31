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
 * What says two resources that share an identifier are different entities:
 * what the two state that cannot both be true of one. A fact one of them
 * leaves out is never at odds.
 *
 * @remarks
 * - `BirthDatesAtOdds`: they are Patients who each state a birth date,
 *   and the dates differ (`Patient.areBornOnDifferentDays`).
 * - `PatientsAtOdds`: they are records of patients who are evidently two
 *   people (`gradeCandidatesByIdentifier`). Not when whose record one of
 *   them is is only not known.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  BirthDatesAtOdds: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  PatientsAtOdds: Record<never, never>
}>

const { BirthDatesAtOdds, PatientsAtOdds, $is, $match } = Data.taggedEnum<Type>()

/**
 * What `queryResource` and `stored` say of themselves that makes them
 * different entities: `BirthDatesAtOdds` for two Patients born on
 * different days (`Patient.areBornOnDifferentDays`), else `None`. Evidence
 * that takes more than the two resources to find (`PatientsAtOdds`)
 * is not found here.
 */
const betweenResources = (queryResource: FhirResource, stored: FhirResource): Option.Option<Type> =>
  queryResource.resourceType === 'Patient' &&
  stored.resourceType === 'Patient' &&
  Patient.areBornOnDifferentDays(queryResource, stored)
    ? Option.some(BirthDatesAtOdds())
    : Option.none()

export { $is, $match, betweenResources, BirthDatesAtOdds, PatientsAtOdds }
export type { Type }
