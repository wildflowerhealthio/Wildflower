import { Schema } from 'effect'

import { StructNoContext, mutableEncoded } from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { BackboneElement, IdentifierAndReference } from '../../data-types/index.ts'
import * as ProvenanceAgent from './provenance-agent.ts'

/**
 * FHIR R4 value set for `Provenance.entity.role` (the required
 * `provenance-entity-role` binding): derivation | revision | quotation |
 * source | removal.
 */
const RoleSchema = Schema.Literal('derivation', 'revision', 'quotation', 'source', 'removal')

const ProvenanceEntityStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    role: RoleSchema,
    what: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
    agent: Schema.optionalWith(mutableEncoded(Schema.Array(ProvenanceAgent.Schema)), {
      default: (): readonly (typeof ProvenanceAgent.Schema.Type)[] => [],
    }),
  })
)

/**
 * Wire schema for FHIR R4 `Provenance.entity` — a record or other entity the
 * activity used, such as the source a record was derived from.
 *
 * @remarks
 * `role` and `what` are required (1..1); `agent`, who the entity is
 * attributed to, is typed through {@link ProvenanceAgent.Schema}, the shape
 * of `Provenance.agent`.
 */
const ProvenanceEntitySchema: Schema.Schema<
  typeof ProvenanceEntityStruct.Type,
  FhirR4.ProvenanceEntity,
  never
> = ProvenanceEntityStruct

export { ProvenanceEntitySchema as Schema, RoleSchema }
