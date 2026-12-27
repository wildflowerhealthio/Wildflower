import type { Coding, IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResource, Observation } from '@wildflowerhealthio/fhir-r4/resources'
import type { Brand, Schema } from 'effect'

import type * as Derivation from '../derivation/derivation.ts'

/**
 * An Observation a rule made: stored under an id the rule decides, tagged as
 * derived, and naming its rule as its `method`.
 *
 * @remarks
 * What a rule makes is always an Observation, whatever it read: a day's sleep,
 * a day's sleep quality, the medications taken on a day are each a statement
 * about the person at a time.
 *
 * Its sources are whole only in its Provenance. `derivedFrom` names those of
 * them FHIR lets it name (an Observation, a QuestionnaireResponse, a
 * DocumentReference), so a day's sleep names its spans there and a day's
 * medications, read from `MedicationAdministration`s, names none.
 */
interface Type
  extends
    Omit<Observation.Type, 'id' | 'status' | 'method' | 'derivedFrom'>,
    Brand.Brand<'DerivedObservation'> {
  readonly id: string
  readonly status: 'final'
  /** The rule and its version. */
  readonly method: MethodOf
  /** The sources `derivedFrom` may name. Unversioned. */
  readonly derivedFrom: ReadonlyArray<SourceReference>
}

type MethodOf = unknown
type SourceReference = typeof IdentifierAndReference.ReferenceSchema.Type

/** `meta.tag`'s coding on everything derived, whatever the rule. */
declare const DERIVED_TAG: Coding.Type

/** Decodes a stored Observation carrying the tag, a method and its sources. */
declare const DerivedObservationSchema: Schema.Schema<Type, Observation.Type>

/** What a rule states; `make` adds the id, the tag, the method and the sources. */
interface Statement {
  /** What the value is of, within the rule and the patient: the day. Part of the id. */
  readonly key: string
  /** At least one: nothing is derived from nothing. */
  readonly sources: readonly [FhirResource.Type, ...FhirResource.Type[]]
  /** `code`, `effective[x]`, `value[x]`, `component`, `category`. */
  readonly observed: Pick<
    Observation.Type,
    | 'category'
    | 'code'
    | 'effectivePeriod'
    | 'valueQuantity'
    | 'valueCodeableConcept'
    | 'component'
  >
}

declare const make: (
  derivation: Derivation.Type<unknown>,
  context: Derivation.Context,
  statement: Statement
) => Type

/** The id `make` stores a statement under: `localResourceId` over the rule, the patient and the key. */
declare const idOf: (
  derivation: Derivation.Type<unknown>,
  patientId: string,
  key: string
) => string

/**
 * Whether two say the same thing: everything `make` and the rule decided,
 * and nothing the server did (`meta.versionId`, `meta.lastUpdated`, `text`).
 * The one rule for "out of date".
 */
declare const isSameAs: (stored: Type) => (made: Type) => boolean

export { DERIVED_TAG, idOf, isSameAs, make, DerivedObservationSchema as Schema }
export type { Statement, Type }
