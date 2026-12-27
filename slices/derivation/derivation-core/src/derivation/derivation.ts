import type { FhirResource, ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import type { DateTime, Schema } from 'effect'

import type * as DerivedObservation from '../derived-observation/derived-observation.ts'

/**
 * A rule that works derived Observations out of a patient's record: what it
 * reads, and what it makes of what it read.
 *
 * @remarks
 * A rule is a value, not a stored resource. Its `canonical` and `version` are
 * what it writes into everything it makes, and what a reader of the record
 * finds it by.
 *
 * `Source` is what the rule reads, narrowed: a sleep span for the sleep of a
 * day, a `MedicationAdministration` for the medications taken on one. A
 * resource found that does not decode is counted and left out, never fatal.
 */
interface Type<Source> {
  /** Names the rule for good. Part of every derived id: never change one. */
  readonly canonical: URL
  /** Moves when the rule's answer could. Written to `Observation.method`. */
  readonly version: string
  /** For a person: "Sleep each day". */
  readonly title: string
  /** The searches that find the rule's sources in a patient's record, one for each type it reads. */
  readonly sourceQueries: ReadonlyArray<SourceQuery>
  /** Narrows one resource found to a source. */
  readonly SourceSchema: Schema.Schema<Source, FhirResource.Type>
  /**
   * What the sources make. Pure: the same sources in the same zone make the
   * same Observations, in any order of sources.
   */
  readonly derive: (
    sources: ReadonlyArray<Source>,
    context: Context
  ) => ReadonlyArray<DerivedObservation.Type>
}

/** What a rule is told that the sources do not say. */
interface Context {
  readonly patientId: string
  /** Where a day starts and ends. The caller's; the core has no zone of its own. */
  readonly zone: DateTime.TimeZone
}

/** One type's search, the patient and the derived tag aside. */
interface SourceQuery {
  readonly resourceType: ResourceType.Type
  readonly parameters: Readonly<Record<string, string>>
}

/** The Observations of `patientId` the rule has made, as a search. */
declare const derivedQuery: (derivation: Type<unknown>, patientId: string) => SourceQuery

export { derivedQuery }
export type { Context, SourceQuery, Type }
