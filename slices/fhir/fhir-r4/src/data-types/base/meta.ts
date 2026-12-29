import { Schema } from 'effect'

import { mutableEncoded, OrNullAsOptional } from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as Coding from '../complex/coding.ts'
import { registerDatatypeSchema } from './datatype-registry.ts'
import { InstantSchema } from './primitives.ts'

const MetaStruct = Schema.Struct({
  lastUpdated: OrNullAsOptional(InstantSchema),
  // Canonical URLs identifying the StructureDefinition profiles this
  // resource conforms to. Required for US Core / SMART / USCDI profile
  // declarations (https://hl7.org/fhir/R4/resource.html#Meta).
  profile: Schema.Array(Schema.String).pipe(
    mutableEncoded,
    Schema.optionalWith({ default: (): readonly string[] => [] })
  ),
  security: Schema.Array(Schema.suspend(() => Coding.Schema)).pipe(
    mutableEncoded,
    Schema.optionalWith({ default: (): readonly (typeof Coding.Schema.Type)[] => [] })
  ),
  source: OrNullAsOptional(Schema.String),
  tag: Schema.Array(Schema.suspend(() => Coding.Schema)).pipe(
    mutableEncoded,
    Schema.optionalWith({ default: (): readonly (typeof Coding.Schema.Type)[] => [] })
  ),
  versionId: OrNullAsOptional(Schema.String),
}).pipe(mutableEncoded)

const MetaSchema: Schema.Schema<typeof MetaStruct.Type, FhirR4.Meta, never> = MetaStruct

registerDatatypeSchema('Meta', MetaSchema)

export { MetaSchema as Schema }
