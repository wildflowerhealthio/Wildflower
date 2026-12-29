import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import { BackboneElement, CodeableConcept, IdentifierAndReference } from '../../data-types/index.ts'

const ListEntryStruct = mutableEncoded(
  StructNoContext({
    ...BackboneElement.fields,
    flag: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    deleted: OrNullAsOptional(Schema.Boolean),
    date: OrNullAsOptional(DateTimeSchema),
    item: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
  })
)

/**
 * Wire schema for FHIR R4 `List.entry` — one item on a list: the resource it
 * references (`item`, of any type), with the flag, deletion mark and date the
 * list keeps for it.
 */
const ListEntrySchema: Schema.Schema<typeof ListEntryStruct.Type, FhirR4.ListEntry, never> =
  ListEntryStruct

export { ListEntrySchema as Schema }
