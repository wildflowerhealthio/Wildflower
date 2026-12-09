import { Schema } from 'effect'

import { StructNoContext, mutableEncoded } from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { BackboneElement, CodeableConcept, IdentifierAndReference } from '../../data-types/index.ts'

const ConsentProvisionActorStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    role: Schema.suspend(() => CodeableConcept.Schema),
    reference: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
  })
)

/**
 * Wire schema for FHIR R4 `Consent.provision.actor` — who the rule applies
 * to, in what role: the client a grant is given to, say.
 *
 * @remarks
 * `role` and `reference` are both required (1..1).
 */
const ConsentProvisionActorSchema: Schema.Schema<
  typeof ConsentProvisionActorStruct.Type,
  FhirR4.ConsentProvisionActor,
  never
> = ConsentProvisionActorStruct

export { ConsentProvisionActorSchema as Schema }
