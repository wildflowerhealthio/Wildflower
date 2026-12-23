import { type Arbitrary, type FastCheck, Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { BackboneElement, CodeableConcept, Coding, Period } from '../../data-types/index.ts'
import * as ConsentProvisionActor from './consent-provision-actor.ts'
import * as ConsentProvisionData from './consent-provision-data.ts'

/** FHIR R4 value set for `Consent.provision.type` (`consent-provision-type`): deny | permit. */
const TypeSchema = Schema.Literal('deny', 'permit')

const codeableConceptArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
  { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
)

const codingArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => Coding.Schema))),
  { default: (): readonly (typeof Coding.Schema.Type)[] => [] }
)

// Every field but the recursive `provision` array, which needs the explicit
// `ConsentProvisionType` below to type its self-reference.
const nonRecursiveFields = {
  ...BackboneElement.fields,
  type: OrNullAsOptional(TypeSchema),
  period: OrNullAsOptional(Schema.suspend(() => Period.Schema)),
  actor: Schema.optionalWith(mutableEncoded(Schema.Array(ConsentProvisionActor.Schema)), {
    default: (): readonly (typeof ConsentProvisionActor.Schema.Type)[] => [],
  }),
  action: codeableConceptArray,
  securityLabel: codingArray,
  purpose: codingArray,
  class: codingArray,
  code: codeableConceptArray,
  dataPeriod: OrNullAsOptional(Schema.suspend(() => Period.Schema)),
  data: Schema.optionalWith(mutableEncoded(Schema.Array(ConsentProvisionData.Schema)), {
    default: (): readonly (typeof ConsentProvisionData.Schema.Type)[] => [],
  }),
}

/**
 * Decoded shape of {@link ConsentProvisionSchema}. Written out explicitly
 * (rather than inferred) because the schema is recursive through the nested
 * `provision` array — TypeScript cannot infer a type for a self-referential
 * schema constant.
 */
interface ConsentProvisionType extends Schema.Struct.Type<typeof nonRecursiveFields> {
  readonly provision: readonly ConsentProvisionType[]
}

/**
 * Wire schema for FHIR R4 `Consent.provision` — one rule of a consent: whether
 * it permits or denies, for whom, which actions on which data, and when,
 * with exceptions to it nested under its own `provision`.
 */
const ConsentProvisionSchema: Schema.Schema<ConsentProvisionType, FhirR4.ConsentProvision, never> =
  mutableEncoded(
    StructNoContext({
      ...nonRecursiveFields,
      // Override `Arbitrary.make(...)` to always emit `[]`: each nested provision
      // carries the whole field set again, so unbounded recursion makes property
      // tests intractable. Nesting is exercised by explicit fixtures.
      provision: Schema.optionalWith(
        mutableEncoded(
          Schema.Array(Schema.suspend(() => ConsentProvisionSchema)).annotations({
            arbitrary:
              (): Arbitrary.LazyArbitrary<readonly ConsentProvisionType[]> =>
              (fc: typeof FastCheck) =>
                fc.constant([]),
          })
        ),
        { default: (): readonly ConsentProvisionType[] => [] }
      ),
    })
  )

export { ConsentProvisionSchema as Schema, TypeSchema, type ConsentProvisionType as Type }
