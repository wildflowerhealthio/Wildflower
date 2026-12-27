import { Derivation } from '@wildflowerhealthio/derivation-core'
import type { DerivationRead } from '@wildflowerhealthio/derivation-react'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr } from 'effect'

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

/**
 * What the rule's searches found of the patient's own record, for telling
 * where a source that counts no longer stands.
 */
interface SourcesFound {
  /** What the rule read. */
  readonly read: ReadonlyArray<FhirResourceWithId>
  /** What the rule would read and could not decode. */
  readonly unreadable: ReadonlyArray<FhirResourceWithId>
  /** Everything the searches found, the rule's or not. */
  readonly found: ReadonlyArray<FhirResourceWithId>
}

/** What `read`, a reading of `patientId`'s record, left out. */
const leftOutOfRecord = (
  read: Pick<DerivationRead, 'sources' | 'stored'>,
  patientId: string
): LeftOutOfRecord => {
  const isOwn = ({ resource }: Derivation.LeftOut): boolean =>
    Derivation.isAboutPatient(patientId)(resource)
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

/**
 * What the rule's searches found of `patientId`'s own record, for telling
 * where a saved value's source stands: what the rule read, what it would
 * read and could not decode, and everything found that is the patient's.
 */
const sourcesFoundOf = (
  read: Pick<DerivationRead, 'sources' | 'stored'>,
  patientId: string
): SourcesFound => ({
  read: read.sources.decoded,
  unreadable: leftOutOfRecord(read, patientId).ownSources.map(({ resource }) => resource),
  found: read.sources.found.filter(Derivation.isAboutPatient(patientId)),
})

export { leftOutOfRecord, sourcesFoundOf }
export type { LeftOutOfRecord, SourcesFound }
