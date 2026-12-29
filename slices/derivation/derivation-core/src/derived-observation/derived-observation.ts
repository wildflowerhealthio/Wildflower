import {
  Coding,
  IdentifierAndReference,
  Meta,
  narrowFields,
  type Quantity,
  WILDFLOWER_CODE_SYSTEM_BASE,
  withMandatoryId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { joinIdComponents, localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  Observation,
  type ResourceType,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option, Order, Schema } from 'effect'

import type * as Derivation from '../derivation/derivation.ts'
import * as RuleDevice from '../rule-device/rule-device.ts'

/** Wildflower's code system for derived data. */
const DERIVATION_SYSTEM = `${WILDFLOWER_CODE_SYSTEM_BASE}/derivation`

/** `meta.tag`'s coding on everything derived, whatever the rule. */
const DERIVED_TAG: Coding.Type = Schema.decodeSync(Coding.Schema)({
  system: DERIVATION_SYSTEM,
  code: 'derived',
  display: 'Derived',
})

/** Whether `resource` carries the derived tag: a rule made it. */
const isDerived = (resource: Pick<FhirResourceWithId, 'meta'>): boolean =>
  (resource.meta?.tag ?? []).some(
    ({ system, code }) => system?.href === DERIVED_TAG.system?.href && code === DERIVED_TAG.code
  )

/** What a derived Observation's `status` is: `final`, or `entered-in-error` once nothing supports it. */
const DerivedStatusSchema = Schema.Literal('final', 'entered-in-error')

/**
 * An Observation a rule made: stored under an id the rule decides, tagged as
 * derived, and naming the rule at its version as its `device`.
 *
 * @remarks
 * What a rule makes is always an Observation, whatever it read: a day's sleep,
 * a day's sleep quality, the medications taken on a day are each a statement
 * about the person at a time.
 *
 * Its sources are whole only in its Provenance. `derivedFrom` names those of
 * them R4 lets it name ({@link DERIVED_FROM_TYPES}), unversioned so they still
 * resolve, so a day's sleep names its spans there and a day's medications,
 * read from `MedicationAdministration`s, names none.
 */
const DerivedObservationSchema = narrowFields(
  Schema.typeSchema(withMandatoryId(Observation.Schema)),
  {
    status: DerivedStatusSchema,
    device: Schema.typeSchema(IdentifierAndReference.ReferenceSchema),
  }
).pipe(
  Schema.filter(isDerived, { message: () => 'expected the derived tag' }),
  Schema.brand('DerivedObservation')
)

type Type = typeof DerivedObservationSchema.Type

/**
 * An Observation a record holds under a rule's codes: as the rule wrote it,
 * as someone changed it since, or never a rule's at all. So its status may be
 * `amended`, and it may have no derived tag or no `device`.
 */
const StoredSchema = Schema.typeSchema(withMandatoryId(Observation.Schema))

type Stored = typeof StoredSchema.Type

/** A value a rule states: a quantity, such as a decimal number of hours, or a count. */
type Value =
  | { readonly valueQuantity: Quantity.Type; readonly valueInteger: null }
  | { readonly valueInteger: number; readonly valueQuantity: null }

/** What a rule states; `make` adds the id, the tag, the device, the subject and the sources. */
interface Statement {
  /** What the value is of, within the rule and the patient: the day and the code. Part of the id. */
  readonly key: Arr.NonEmptyReadonlyArray<string>
  /** At least one: nothing is derived from nothing. */
  readonly sources: Arr.NonEmptyReadonlyArray<FhirResourceWithId>
  readonly observed: Pick<Observation.Type, 'category' | 'code' | 'effectivePeriod'> & Value
}

/** A derived Observation as a rule made it, with the sources it was made from as they were read. */
interface Made {
  readonly observation: Type
  readonly sources: Arr.NonEmptyReadonlyArray<FhirResourceWithId>
}

/**
 * The resource types R4 lets `Observation.derivedFrom` name. A source of any
 * other type is named by the Provenance alone.
 */
const DERIVED_FROM_TYPES: ReadonlySet<ResourceType.Type> = new Set([
  'DocumentReference',
  'ImagingStudy',
  'Media',
  'MolecularSequence',
  'Observation',
  'QuestionnaireResponse',
])

/** The sources `derivedFrom` names: those of {@link DERIVED_FROM_TYPES}, unversioned, each once, in order. */
const derivedFromOf = (
  sources: ReadonlyArray<FhirResourceWithId>
): ReadonlyArray<IdentifierAndReference.ReferenceType> =>
  Arr.sort(
    Arr.dedupe(
      sources
        .filter(({ resourceType }) => DERIVED_FROM_TYPES.has(resourceType))
        .map(literalReferenceOf)
    ),
    Order.string
  ).map((reference) => ({ ...IdentifierAndReference.emptyReference, reference }))

/** A decoded `Observation` with every optional slot empty, for a statement to be spread onto. */
const emptyObservation: Observation.Type = Schema.decodeUnknownSync(Observation.Schema)({
  resourceType: 'Observation',
  status: 'final',
  code: {},
})

/** A decoded `Meta` carrying only the derived tag. */
const derivedMeta: typeof Meta.Schema.Type = Schema.decodeSync(Meta.Schema)({
  tag: [Schema.encodeSync(Coding.Schema)(DERIVED_TAG)],
})

/** The id `make` stores a statement under: `localResourceId` over the rule's canonical URL, the patient and the key. */
const idOf = (
  derivation: Pick<RuleDevice.RuleAtVersion, 'canonical'>,
  patientId: string,
  key: Arr.NonEmptyReadonlyArray<string>
): string =>
  localResourceId(derivation.canonical.href, 'Observation', joinIdComponents([patientId, ...key]))

/** What `derivation` states in `context`, as the Observation it stores, `final`, with its sources. */
const make = (
  derivation: RuleDevice.RuleAtVersion,
  context: Derivation.Context,
  { key, sources, observed }: Statement
): Made => ({
  observation: Schema.decodeSync(DerivedObservationSchema)({
    ...emptyObservation,
    ...observed,
    id: idOf(derivation, context.patientId, key),
    meta: derivedMeta,
    status: 'final',
    subject: IdentifierAndReference.referenceTo({
      resourceType: 'Patient',
      id: context.patientId,
    }),
    device: RuleDevice.referenceOf(derivation),
    derivedFrom: derivedFromOf(sources),
  }),
  sources,
})

/** `stored` as nothing supports it any more: `entered-in-error`, otherwise as it was. */
const withdraw = (stored: Stored): Stored => ({ ...stored, status: 'entered-in-error' })

/**
 * A respect in which a stored value can differ from what the rule makes:
 * its number, its unit, its status, its period, its code, what worked it out
 * (`device`), the sources it names (`derivedFrom`), whether it carries the
 * derived tag, or any other detail the rule decides.
 */
type Difference =
  | 'value'
  | 'unit'
  | 'status'
  | 'period'
  | 'code'
  | 'device'
  | 'sources'
  | 'derivedTag'
  | 'otherDetail'

const WireFields = Schema.Record({ key: Schema.String, value: Schema.Unknown })

/** An Observation's wire JSON with nothing a server sets: no `text`, and of `meta` only the derived tag. */
const sayingOf = (observation: Stored): Readonly<Record<string, unknown>> => {
  const { valueQuantity, ...wire }: Record<string, unknown> & { readonly valueQuantity?: unknown } =
    Schema.encodeSync(Observation.Schema)({
      ...observation,
      meta: isDerived(observation) ? derivedMeta : null,
      text: null,
    })
  const { value, ...unit } = Option.getOrElse(
    Schema.decodeUnknownOption(WireFields)(valueQuantity),
    (): Readonly<Record<string, unknown>> => ({})
  )
  return { ...wire, 'valueQuantity.value': value, 'valueQuantity.unit': unit }
}

/** Which respect each key of {@link sayingOf} belongs to; every other key is `otherDetail`. */
const RESPECT_OF_KEY: Readonly<Record<string, Difference>> = {
  'valueQuantity.value': 'value',
  valueInteger: 'value',
  'valueQuantity.unit': 'unit',
  status: 'status',
  effectivePeriod: 'period',
  code: 'code',
  device: 'device',
  derivedFrom: 'sources',
  meta: 'derivedTag',
}

/** The order respects are named in. */
const RESPECTS_IN_ORDER: ReadonlyArray<Difference> = [
  'value',
  'unit',
  'status',
  'period',
  'code',
  'device',
  'sources',
  'derivedTag',
  'otherDetail',
]

/**
 * In which respects `stored` says something other than `made`: everything
 * `make` and the rule decided, and nothing the server did. Empty exactly when
 * they say the same thing ({@link isSameAs}).
 */
const differencesOf =
  (stored: Stored) =>
  (made: Type): ReadonlyArray<Difference> => {
    const storedSaying = sayingOf(stored)
    const madeSaying = sayingOf(made)
    const differing = new Set(
      [...new Set([...Object.keys(storedSaying), ...Object.keys(madeSaying)])]
        .filter((key) => JSON.stringify(storedSaying[key]) !== JSON.stringify(madeSaying[key]))
        .map((key): Difference => RESPECT_OF_KEY[key] ?? 'otherDetail')
    )
    return RESPECTS_IN_ORDER.filter((respect) => differing.has(respect))
  }

/**
 * Whether two say the same thing: no respect in which they differ
 * ({@link differencesOf}). The one rule for "out of date".
 */
const isSameAs =
  (stored: Stored) =>
  (made: Type): boolean =>
    differencesOf(stored)(made).length === 0

export {
  DERIVED_FROM_TYPES,
  DERIVED_TAG,
  DerivedObservationSchema as Schema,
  DerivedStatusSchema,
  differencesOf,
  idOf,
  isDerived,
  isSameAs,
  make,
  StoredSchema,
  withdraw,
}
export type { Difference, Made, Statement, Stored, Type, Value }
