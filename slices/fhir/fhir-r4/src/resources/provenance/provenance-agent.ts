import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { BackboneElement, CodeableConcept, IdentifierAndReference } from '../../data-types/index.ts'

const ProvenanceAgentStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    type: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    role: Schema.optionalWith(
      mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
      { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
    ),
    who: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
    onBehalfOf: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
  })
)

/**
 * Wire schema for FHIR R4 `Provenance.agent` — who took part in the activity,
 * how, and on whose behalf; `Provenance.entity.agent` has the same shape.
 *
 * @remarks
 * `who` is required (1..1); `type`, `role` and `onBehalfOf` are optional.
 */
const ProvenanceAgentSchema: Schema.Schema<
  typeof ProvenanceAgentStruct.Type,
  FhirR4.ProvenanceAgent,
  never
> = ProvenanceAgentStruct

export { ProvenanceAgentSchema as Schema }
