import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import '../../data-types/register-all.ts'
import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import {
  Annotation,
  CodeableConcept,
  DomainResource,
  FhirString,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import * as ListEntry from './list-entry.ts'

const listJsonSchema = {
  type: 'object',
  title: 'List',
  description: 'A list is a curated collection of resources.',
  required: ['resourceType', 'status', 'mode'],
  properties: {
    resourceType: { type: 'string', enum: ['List'] },
    id: { type: 'string', description: 'Logical id of this artifact.' },
    meta: { type: 'object', description: 'Metadata about the resource.' },
    implicitRules: {
      type: 'string',
      format: 'uri',
      description: 'A set of rules under which this content was created.',
    },
    language: { type: 'string', description: 'Language of the resource content.' },
    text: { type: 'object', description: 'Human-readable summary of the resource.' },
    contained: { type: 'array', items: { type: 'object' } },
    extension: { type: 'array', items: { type: 'object' } },
    modifierExtension: { type: 'array', items: { type: 'object' } },
    identifier: {
      type: 'array',
      items: { type: 'object' },
      description:
        'Identifier for the List assigned for business purposes outside the context of FHIR.',
    },
    status: {
      type: 'string',
      enum: ['current', 'retired', 'entered-in-error'],
      description: 'Indicates the current state of this list.',
    },
    mode: {
      type: 'string',
      enum: ['working', 'snapshot', 'changes'],
      description:
        'How this list was prepared: a working list maintained over time, a snapshot of a list of items from another source, or a list of changes made to another list.',
    },
    title: { type: 'string', description: 'A label for the list assigned by the author.' },
    code: {
      type: 'object',
      description: 'This code defines the purpose of the list - why it was created.',
    },
    subject: {
      type: 'object',
      description:
        'The common subject (or patient) of the resources that are in the list if there is one.',
    },
    encounter: {
      type: 'object',
      description: 'The encounter that is the context in which this list was created.',
    },
    date: {
      type: 'string',
      format: 'date-time',
      description: 'The date that the list was prepared.',
    },
    source: {
      type: 'object',
      description:
        'The entity responsible for deciding what the contents of the list were. Where the list was created by a human, this is the same as the author of the list.',
    },
    orderedBy: {
      type: 'object',
      description: 'What order applies to the items in the list.',
    },
    note: {
      type: 'array',
      items: { type: 'object' },
      description: 'Comments that apply to the overall list.',
    },
    entry: {
      type: 'array',
      items: { type: 'object' },
      description: 'Entries in this list.',
    },
    emptyReason: {
      type: 'object',
      description: 'If the list is empty, why the list is empty.',
    },
  },
} as const

/** FHIR R4 value set for `List.status`: current | retired | entered-in-error. */
const StatusSchema = Schema.Literal('current', 'retired', 'entered-in-error')

/** FHIR R4 value set for `List.mode`: working | snapshot | changes. */
const ModeSchema = Schema.Literal('working', 'snapshot', 'changes')

const ListStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('List') }),
  mutableEncoded(
    StructNoContext({
      ...DomainResource.fields,
      id: OrNullAsOptional(Schema.String),
      identifier: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.IdentifierSchema))),
        {
          default: (): readonly (typeof IdentifierAndReference.IdentifierSchema.Type)[] => [],
        }
      ),
      status: StatusSchema,
      mode: ModeSchema,
      title: FhirString.Optional,
      code: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      subject: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      encounter: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      date: OrNullAsOptional(DateTimeSchema),
      source: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      orderedBy: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      note: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Annotation.Schema))),
        { default: (): readonly (typeof Annotation.Schema.Type)[] => [] }
      ),
      entry: Schema.optionalWith(mutableEncoded(Schema.Array(ListEntry.Schema)), {
        default: (): readonly (typeof ListEntry.Schema.Type)[] => [],
      }),
      emptyReason: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
    })
  )
).annotations({ jsonSchema: listJsonSchema })

/**
 * Wire schema for a FHIR R4 `List` — a curated, ordered collection of
 * references to other resources: a problem, medication or allergy list, or a
 * person's own selection.
 *
 * @remarks
 * `entry` keeps the order it was written in. The invariants `lst-1`
 * (`emptyReason` only on an empty list), `lst-2` (`entry.deleted` only in
 * `changes` mode) and `lst-3` (`entry.date` only in `working` mode) are not
 * enforced.
 */
const ListSchema: Schema.Schema<typeof ListStruct.Type, FhirR4.List, never> = ListStruct

/** A decoded `List` — the type {@link ListSchema} produces. */
type Type = typeof ListSchema.Type

export { ListSchema as Schema, ModeSchema, StatusSchema }
export type { Type }
