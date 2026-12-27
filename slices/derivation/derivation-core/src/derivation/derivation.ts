import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  type ResourceType,
  TokenSearchParam,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, DateTime, Either, Option, ParseResult, pipe, Schema } from 'effect'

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
 * resource found that the rule does not read (a walk, a withdrawn span) is
 * no source and is not counted; one it reads that is another patient's or
 * does not decode is left out and counted ({@link decodeSources}), never
 * fatal.
 */
interface Type<Source extends FhirResourceWithId> {
  /** Names the rule for good. Part of every derived id: never change one. */
  readonly canonical: URL
  /** Moves when the rule's answer could. Its `RuleDevice` is the rule at this version. */
  readonly version: string
  /** For a person: "Sleep each day". */
  readonly title: string
  /**
   * What one of its sources is called for a person, as a count says it:
   * "1 sleep span from the watch", "3 sleep spans from the watch".
   */
  readonly sourceNoun: { readonly singular: string; readonly plural: string }
  /**
   * The searches that find the rule's sources, one for each type it reads,
   * the patient aside, in parameters `fhir-r4`'s typed client takes. What
   * they find beyond the sources, the rule does not {@link Type.reads | read}.
   */
  readonly sourceQueries: ReadonlyArray<Query>
  /**
   * The codes of what it makes, one for each Observation of a day: its stored
   * values are found by them ({@link storedQuery}). Never change one.
   */
  readonly derivedCodes: Arr.NonEmptyReadonlyArray<DerivedCode>
  /**
   * Whether a resource found is of the kind the rule reads, and not
   * withdrawn: a sleeping span, not a walk. One that is and does not decode
   * is left out, saying why.
   */
  readonly reads: (found: FhirResourceWithId) => boolean
  /** Narrows one resource the rule {@link Type.reads | reads} to a source. */
  readonly SourceSchema: Schema.Schema<Source, FhirResourceWithId>
  /**
   * What the sources state. Pure: the same sources in the same zone state the
   * same things, in any order of sources.
   */
  readonly derive: (
    sources: ReadonlyArray<Source>,
    context: Context
  ) => ReadonlyArray<DerivedObservation.Statement>
  /**
   * Every day a resource counts toward in `zone`, as `2026-12-26`, earliest
   * first: a value the rule made or stored, its own day; a resource it
   * {@link Type.reads | reads}, decoded or not, the days of the values it
   * would count in by its time; anything else, none. Needs no other resource, so a page
   * groups by day without working days out.
   */
  readonly daysOf: (
    zone: DateTime.TimeZone
  ) => (resource: FhirResourceWithId) => ReadonlyArray<string>
}

/** A code a rule's Observations are stored under, as a token search names it. */
interface DerivedCode {
  readonly system: string
  readonly code: string
  /** What a value under it is called for a person: "Night's sleep". */
  readonly display: string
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

/** A resource of the kind looked for that is another patient's or does not decode, and why. */
interface LeftOut {
  readonly resource: FhirResourceWithId
  /** Where the decode failed and why, in one line: `effectivePeriod.end: Expected …, actual null`. */
  readonly summary: string
  /** The decode's whole reason, as Effect's tree of it. */
  readonly reason: string
}

/** `error` as a {@link LeftOut}'s words: its first issue in one line, and the whole tree. */
const leftOutWordsOf = (error: ParseResult.ParseError): Pick<LeftOut, 'summary' | 'reason'> => ({
  summary: pipe(
    Arr.head(ParseResult.ArrayFormatter.formatErrorSync(error)),
    Option.map(({ path, message }) =>
      path.length === 0 ? message : `${path.map(String).join('.')}: ${message}`
    ),
    Option.getOrElse(() => error.message)
  ),
  reason: ParseResult.TreeFormatter.formatErrorSync(error),
})

/** What is read of the resources found: those decoded, and those left out. */
interface Read<A> {
  readonly decoded: ReadonlyArray<A>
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
        code: TokenSearchParam.anyOf(
          Arr.map(
            derivation.derivedCodes,
            ({ system, code }) =>
              `${TokenSearchParam.escape(system)}|${TokenSearchParam.escape(code)}`
          )
        ),
      },
    },
    patientId
  )

/** The id of the patient `resource` is about, by its `subject` or its `patient`; none when it names none. */
const patientIdOf = (resource: FhirResourceWithId): Option.Option<string> =>
  pipe(
    Option.fromNullable('subject' in resource ? resource.subject : null),
    Option.orElse(() => Option.fromNullable('patient' in resource ? resource.patient : null)),
    Option.flatMap((reference) => IdentifierAndReference.referencedIdOf(reference, 'Patient'))
  )

/**
 * Whether `resource` is `patientId`'s: its `subject` or its `patient` names
 * them. A resource found that is not is another patient's, never in a plan:
 * the one place that says which.
 */
const isAboutPatient =
  (patientId: string) =>
  (resource: FhirResourceWithId): boolean =>
    Option.contains(patientIdOf(resource), patientId)

/**
 * Of the resources found, those `isCandidate` keeps, each decoded by
 * `schema` when it is `patientId`'s and left out, saying why, when it is
 * another patient's or does not decode. The rest are dropped unseen.
 */
const readFound = <A>(
  isCandidate: (found: FhirResourceWithId) => boolean,
  decode: (found: FhirResourceWithId) => Either.Either<A, ParseResult.ParseError>,
  patientId: string,
  found: ReadonlyArray<FhirResourceWithId>
): Read<A> => {
  const [leftOut, decoded] = Arr.partitionMap(found.filter(isCandidate), (resource) =>
    isAboutPatient(patientId)(resource)
      ? Either.mapLeft(decode(resource), (error): LeftOut => ({
          resource,
          ...leftOutWordsOf(error),
        }))
      : Either.left({
          resource,
          summary: `is not about Patient/${patientId}`,
          reason: `is not about Patient/${patientId}`,
        })
  )
  return { decoded, leftOut }
}

/**
 * The resources a source search found, as `derivation` reads them for
 * `patientId`: no derived Observation, so no rule feeds on what a rule made,
 * and none the rule does not read; of the rest, each decoded to a source, or
 * left out with the reason when it is another patient's or does not decode.
 */
const decodeSources = <Source extends FhirResourceWithId>(
  derivation: Type<Source>,
  patientId: string,
  found: ReadonlyArray<FhirResourceWithId>
): Read<Source> =>
  readFound(
    (resource) => !DerivedObservation.isDerived(resource) && derivation.reads(resource),
    Schema.decodeEither(derivation.SourceSchema),
    patientId,
    found
  )

/**
 * Which of `derivation`'s codes `resource` is under: an Observation coded
 * with one of them, the first such, in the rule's order. None for any other
 * resource. The one comparison of a resource's code against a rule's.
 */
const derivedCodeOf =
  (derivation: Pick<Type<FhirResourceWithId>, 'derivedCodes'>) =>
  (resource: FhirResourceWithId): Option.Option<DerivedCode> =>
    resource.resourceType === 'Observation'
      ? Arr.findFirst(derivation.derivedCodes, ({ system, code }) =>
          resource.code.coding.some(
            (coding) => coding.system?.href === new URL(system).href && coding.code === code
          )
        )
      : Option.none()

/** Whether `resource` is an Observation under one of `derivation`'s codes. */
const isUnderDerivedCode =
  <Source extends FhirResourceWithId>(derivation: Type<Source>) =>
  (resource: FhirResourceWithId): boolean =>
    Option.isSome(derivedCodeOf(derivation)(resource))

/**
 * What {@link storedQuery} found, as `derivation`'s stored values for
 * `patientId`: an Observation under none of its codes is not one, and one
 * changed by hand still is, whatever was changed but its codes. Whether a rule
 * wrote it is the plan's to ask, before it withdraws one. Another
 * patient's is left out, saying so: it is never in a plan.
 */
const decodeStored = <Source extends FhirResourceWithId>(
  derivation: Type<Source>,
  patientId: string,
  found: ReadonlyArray<FhirResourceWithId>
): Read<DerivedObservation.Stored> =>
  readFound(
    isUnderDerivedCode(derivation),
    Schema.decodeUnknownEither(DerivedObservation.StoredSchema),
    patientId,
    found
  )

/** Each Observation `derivation` makes of `sources`, with the sources it was made from. */
const run = <Source extends FhirResourceWithId>(
  derivation: Type<Source>,
  sources: ReadonlyArray<Source>,
  context: Context
): ReadonlyArray<DerivedObservation.Made> =>
  derivation
    .derive(sources, context)
    .map((statement) => DerivedObservation.make(derivation, context, statement))

export {
  ASSUMED_ZONE,
  contextFor,
  decodeSources,
  decodeStored,
  derivedCodeOf,
  isAboutPatient,
  patientIdOf,
  run,
  sourceQueriesFor,
  storedQuery,
}
export type { Context, DerivedCode, LeftOut, Query, Read, Type }
