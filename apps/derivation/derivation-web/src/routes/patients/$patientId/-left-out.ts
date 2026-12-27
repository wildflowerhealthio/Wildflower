import { Derivation } from '@wildflowerhealthio/derivation-core'
import type { DerivationRead } from '@wildflowerhealthio/derivation-react'
import { Array as Arr, Option } from 'effect'

/**
 * What a reading of one patient's record left out, split by whose it is: the
 * patient's own, each with the decode's reason, and of the rest only how
 * many, since another patient's data is never shown.
 */
interface LeftOutOfRecord {
  /** The patient's resources found with the rule's sources that it could not read. */
  readonly ownSources: ReadonlyArray<Derivation.LeftOut>
  /** The patient's stored values under the rule's codes that could not be read. */
  readonly ownStored: ReadonlyArray<Derivation.LeftOut>
  /** Entries found with the sources that did not decode as a FHIR resource at all. */
  readonly undecodedSourceCount: number
  /** Entries found among the stored values that did not decode as a FHIR resource at all. */
  readonly undecodedStoredCount: number
  /** Resources the server answered with that are about another patient. */
  readonly otherPatientsCount: number
}

/** What `read`, a reading of `patientId`'s record, left out. */
const leftOutOfRecord = (
  read: Pick<DerivationRead, 'sources' | 'stored'>,
  patientId: string
): LeftOutOfRecord => {
  const isOwn = ({ resource }: Derivation.LeftOut): boolean =>
    Option.contains(Derivation.patientIdOf(resource), patientId)
  const [otherPatientsSources, ownSources] = Arr.partition(read.sources.leftOut, isOwn)
  const [otherPatientsStored, ownStored] = Arr.partition(read.stored.leftOut, isOwn)
  return {
    ownSources,
    ownStored,
    undecodedSourceCount: read.sources.undecodedEntryCount,
    undecodedStoredCount: read.stored.undecodedEntryCount,
    otherPatientsCount: otherPatientsSources.length + otherPatientsStored.length,
  }
}

export { leftOutOfRecord }
export type { LeftOutOfRecord }
