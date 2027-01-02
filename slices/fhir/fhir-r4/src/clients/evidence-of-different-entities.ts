/**
 * Evidence of different entities: what says a stored resource and a
 * query's resource that share an identifier are not of one entity. Sources
 * reuse numbers, so an identifier in common does not make two people, or
 * two people's records, one.
 *
 * @packageDocumentation
 */
import { Data, Option } from 'effect'

import { HumanName } from '../data-types/index.ts'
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
 * - `NamesAtOdds`: they are two Patients or two Practitioners who each state
 *   a name with a family name, and no name of one could be the other's
 *   (`HumanName.areNamesAtOdds`).
 * - `PatientsAtOdds`: they are records of patients who are evidently two
 *   people (`gradeCandidatesByIdentifier`). Not when whose record one of
 *   them is is only not known.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  BirthDatesAtOdds: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesAtOdds: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  PatientsAtOdds: Record<never, never>
}>

const { BirthDatesAtOdds, NamesAtOdds, PatientsAtOdds, $is, $match } = Data.taggedEnum<Type>()

/** Whether `queryResource` and `stored` are two Patients or two Practitioners whose names are at odds (`HumanName.areNamesAtOdds`). */
const areNamedAtOdds = (queryResource: FhirResource, stored: FhirResource): boolean =>
  (queryResource.resourceType === 'Patient' && stored.resourceType === 'Patient') ||
  (queryResource.resourceType === 'Practitioner' && stored.resourceType === 'Practitioner')
    ? HumanName.areNamesAtOdds(queryResource.name, stored.name)
    : false

/**
 * What `queryResource` and `stored` say of themselves that makes them
 * different entities, the first of these that holds: `BirthDatesAtOdds` for
 * two Patients born on different days (`Patient.areBornOnDifferentDays`),
 * `NamesAtOdds` for two people whose names are ({@link areNamedAtOdds});
 * else `None`. Evidence
 * that takes more than the two resources to find (`PatientsAtOdds`)
 * is not found here.
 */
const betweenResources = (queryResource: FhirResource, stored: FhirResource): Option.Option<Type> =>
  Option.firstSomeOf([
    Option.liftPredicate(
      BirthDatesAtOdds(),
      () =>
        queryResource.resourceType === 'Patient' &&
        stored.resourceType === 'Patient' &&
        Patient.areBornOnDifferentDays(queryResource, stored)
    ),
    Option.liftPredicate(NamesAtOdds(), () => areNamedAtOdds(queryResource, stored)),
  ])

export { $is, $match, betweenResources, BirthDatesAtOdds, NamesAtOdds, PatientsAtOdds }
export type { Type }
