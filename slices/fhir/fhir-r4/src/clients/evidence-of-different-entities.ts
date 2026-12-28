/**
 * Evidence of different entities: what says a stored resource and a
 * query's resource that share an identifier are not of one entity. Sources
 * reuse numbers, so an identifier in common does not make two people, or
 * two people's records, one.
 *
 * @packageDocumentation
 */
import { Data } from 'effect'

/**
 * What says two resources that share an identifier are different entities.
 *
 * @remarks
 * - `BornOnDifferentDays`: they are Patients who each state a birth date,
 *   and the dates differ (`Patient.areBornOnDifferentDays`).
 * - `OfDifferentPatients`: they are records of different patients
 *   (`MatchBasis.evidenceOfDifferentEntitiesOf`).
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  BornOnDifferentDays: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  OfDifferentPatients: Record<never, never>
}>

const { BornOnDifferentDays, OfDifferentPatients, $is, $match } = Data.taggedEnum<Type>()

export { $is, $match, BornOnDifferentDays, OfDifferentPatients }
export type { Type }
