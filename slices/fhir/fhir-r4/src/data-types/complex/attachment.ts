import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { Code } from '../base/code.ts'
import { registerDatatypeSchema } from '../base/datatype-registry.ts'
import * as Element from '../base/element.ts'
import * as FhirString from '../base/fhir-string.ts'
import { DateTimeSchema, UriSchema } from '../base/primitives.ts'

const AttachmentStruct = mutableEncoded(
  StructNoContext({
    ...Element.fields,
    contentType: OrNullAsOptional(Code),
    creation: OrNullAsOptional(DateTimeSchema),
    data: OrNullAsOptional(Schema.String),
    // R4 `url`, which may be relative (`Binary/<id>`), so a string, not a `URL`.
    url: OrNullAsOptional(UriSchema),
    hash: OrNullAsOptional(Schema.String),
    language: OrNullAsOptional(Code),
    size: OrNullAsOptional(Schema.Int),
    title: FhirString.Optional,
  })
)

const AttachmentSchema: Schema.Schema<typeof AttachmentStruct.Type, FhirR4.Attachment, never> =
  AttachmentStruct

registerDatatypeSchema('Attachment', AttachmentSchema)

export { AttachmentSchema as Schema }
