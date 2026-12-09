import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { BackboneElement } from '../../data-types/index.ts'

const ConsentPolicyStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    authority: OrNullAsOptional(Schema.String),
    uri: OrNullAsOptional(Schema.String),
  })
)

/**
 * Wire schema for FHIR R4 `Consent.policy` — a policy the consent is made
 * under: who enforces it (`authority`) and where it is written (`uri`).
 *
 * @remarks
 * Both are optional, and both are `uri` in the spec, kept as strings, not
 * narrowed.
 */
const ConsentPolicySchema: Schema.Schema<
  typeof ConsentPolicyStruct.Type,
  FhirR4.ConsentPolicy,
  never
> = ConsentPolicyStruct

export { ConsentPolicySchema as Schema }
