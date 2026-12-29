import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { registerDatatypeSchema } from '../base/datatype-registry.ts'
import * as Element from '../base/element.ts'
import * as FhirString from '../base/fhir-string.ts'
import { DateTimeSchema } from '../base/primitives.ts'
import { ReferenceSchema } from './identifier-and-reference.ts'

const AnnotationStruct = mutableEncoded(
  StructNoContext({
    ...Element.fields,
    authorReference: OrNullAsOptional(Schema.suspend(() => ReferenceSchema)),
    authorString: FhirString.Optional,
    text: FhirString.Schema,
    time: OrNullAsOptional(DateTimeSchema),
  })
)

const AnnotationSchema: Schema.Schema<typeof AnnotationStruct.Type, FhirR4.Annotation, never> =
  AnnotationStruct

registerDatatypeSchema('Annotation', AnnotationSchema)

export { AnnotationSchema as Schema }
