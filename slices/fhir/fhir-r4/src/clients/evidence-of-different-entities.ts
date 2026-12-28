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
 * - `OfDifferentPatients`: they are records of different patients: the
 *   stored record names a stored Patient that is not presumed to be the
 *   query's patient, or names none matched to her and the two name their
 *   patients differently as written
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
