import type { FhirResourceWithId, ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, DateTime, Either, ParseResult, Schema } from 'effect'

import * as DerivedObservation from '../derived-observation/derived-observation.ts'

/**
 * A rule that works derived Observations out of a patient's record: what it
 * reads, and what it makes of what it read.
 *
 * @remarks
 * A rule is a value, not a stored resource. Its `canonical` and `version` are
 * what it writes into everything it makes, as its `RuleDevice`, and what a
 * reader of the record finds it by.
 *
 * `Source` is what the rule reads, narrowed: a sleep span for the sleep of a
 * day, a `MedicationAdministration` for the medications taken on one. A
 * resource found that does not decode is left out and counted
 * ({@link decodeSources}), never fatal.
 */
interface Type<Source extends FhirResourceWithId> {
  /** Names the rule for good. Part of every derived id: never change one. */
  readonly canonical: URL
  /** Moves when the rule's answer could. Its `RuleDevice` is the rule at this version. */
  readonly version: string
  /** For a person: "Sleep each day". */
  readonly title: string
  /** The searches that find the rule's sources, one for each type it reads, the patient aside. */
  readonly sourceQueries: ReadonlyArray<Query>
  /**
   * The codes of what it makes, one for each Observation of a day: its stored
   * values are found by them ({@link storedQuery}). Never change one.
   */
  readonly derivedCodes: Arr.NonEmptyReadonlyArray<DerivedCode>
  /** Narrows one resource found to a source. */
  readonly SourceSchema: Schema.Schema<Source, FhirResourceWithId>
  /**
   * What the sources state. Pure: the same sources in the same zone state the
   * same things, in any order of sources.
   */
  readonly derive: (
    sources: ReadonlyArray<Source>,
    context: Context
  ) => ReadonlyArray<DerivedObservation.Statement>
}

/** A code a rule's Observations are stored under, as a token search names it. */
interface DerivedCode {
  readonly system: string
  readonly code: string
}

/** What a rule is told that the sources do not say. */
interface Context {
  readonly patientId: string
  /** Where a day starts and ends: {@link ASSUMED_ZONE}. */
  readonly zone: DateTime.TimeZone
}

/** One type's search: what a FHIR search of `resourceType` is given. */
interface Query {
  readonly resourceType: ResourceType.Type
  readonly parameters: Readonly<Record<string, string>>
}

/** A resource found that the rule does not read, and the decode's words for why. */
interface LeftOut {
  readonly resource: FhirResourceWithId
  readonly reason: string
}

/** What a rule reads of the resources found: its sources, and those it leaves out. */
interface Read<Source> {
  readonly sources: ReadonlyArray<Source>
  readonly leftOut: ReadonlyArray<LeftOut>
}

/**
 * The zone a day is a day in: Eastern time, until a person's zone is a
 * setting. The one place that says so.
 */
const ASSUMED_ZONE: DateTime.TimeZone = DateTime.zoneUnsafeMakeNamed('America/New_York')

/** The context a rule runs in for `patientId`: its days are {@link ASSUMED_ZONE}'s. */
const contextFor = (patientId: string): Context => ({ patientId, zone: ASSUMED_ZONE })

/** `query` narrowed to `patientId`'s resources. */
const forPatient = (query: Query, patientId: string): Query => ({
  ...query,
  parameters: { ...query.parameters, patient: `Patient/${patientId}` },
})

/** The searches that find `patientId`'s sources of `derivation`. */
const sourceQueriesFor = <Source extends FhirResourceWithId>(
  derivation: Type<Source>,
  patientId: string
): ReadonlyArray<Query> => derivation.sourceQueries.map((query) => forPatient(query, patientId))

/** The search that finds what `derivation` has stored for `patientId`, at any of its versions. */
const storedQuery = <Source extends FhirResourceWithId>(
  derivation: Type<Source>,
  patientId: string
): Query =>
  forPatient(
    {
      resourceType: 'Observation',
      parameters: {
        code: derivation.derivedCodes.map(({ system, code }) => `${system}|${code}`).join(','),
      },
    },
    patientId
  )

/**
 * The resources found, as `derivation` reads them: every derived Observation
 * dropped, so no rule feeds on what a rule made, and every other resource
 * decoded to a source or left out with the decode's message.
 */
const decodeSources = <Source extends FhirResourceWithId>(
  derivation: Type<Source>,
  found: ReadonlyArray<FhirResourceWithId>
): Read<Source> => {
  const decodeSource = Schema.decodeEither(derivation.SourceSchema)
  const [leftOut, sources] = Arr.partitionMap(
    found.filter((resource) => !DerivedObservation.isDerived(resource)),
    (resource) =>
      Either.mapLeft(decodeSource(resource), (error): LeftOut => ({
        resource,
        reason: ParseResult.TreeFormatter.formatErrorSync(error),
      }))
  )
  return { sources, leftOut }
}

/** Each Observation `derivation` makes of `sources`, with the sources it was made from. */
const run = <Source extends FhirResourceWithId>(
  derivation: Type<Source>,
  sources: ReadonlyArray<Source>,
  context: Context
): ReadonlyArray<DerivedObservation.Made> =>
  derivation
    .derive(sources, context)
    .map((statement) => DerivedObservation.make(derivation, context, statement))

export { ASSUMED_ZONE, contextFor, decodeSources, run, sourceQueriesFor, storedQuery }
export type { Context, DerivedCode, LeftOut, Query, Read, Type }
