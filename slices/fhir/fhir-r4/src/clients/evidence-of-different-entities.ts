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
 * - SKETCH (#1470). `NoNameInCommon`: they are of a type matched by name,
 *   each states a name that can be compared, and their type's rule finds
 *   none in common (`HumanNameMatching.haveNoNameInCommon`). Found by
 *   {@link betweenResources}, as `BornOnDifferentDays` is, so everything
 *   that reads evidence reads it with no line of its own: such a match is
 *   graded `possible` (`MatchBasis.gradeOf`, rule 1), the query goes on to
 *   the name stage (`goesToNameStage`), the record may be in a combination
 *   (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`), and the combine dialog
 *   warns of it.
 */
type Type = Data.TaggedEnum<{
  // SKETCH (#1470)
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoNameInCommon: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  BornOnDifferentDays: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OfDifferentPatients: Record<never, never>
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
