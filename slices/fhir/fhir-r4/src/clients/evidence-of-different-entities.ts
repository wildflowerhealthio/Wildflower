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
 * - `UnderDifferentNames`: SKETCH (#1470). They are Patients or
 *   Practitioners who each state a name, and have none in common: for
 *   Patients the family name and the given names (`FamilyAndGiven`), for
 *   Practitioners any agreement.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  BornOnDifferentDays: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OfDifferentPatients: Record<never, never>
  /** SKETCH (#1470) */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  UnderDifferentNames: Record<never, never>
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

/**
 * SKETCH (#1470). The first evidence that `people`, who are all joined by
 * identifiers they share, are more than one: between any two of them,
 * whichever comes first. `None` when nothing says so.
 *
 * @param areNamesEvidence - Whether `UnderDifferentNames` counts. The caller
 *   says no for people one server record already carries every identifier
 *   of: someone has settled that they are one.
 */
declare const amongAnyTwo: (
  people: readonly FhirResource[],
  areNamesEvidence: boolean
) => Option.Option<Type>

export { $is, $match, amongAnyTwo, betweenResources, BornOnDifferentDays, OfDifferentPatients }
export type { Type }
