import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import {
  Code,
  CodeableConcept,
  Coding,
  ContactPoint,
  Datatype,
  DomainResource,
  FhirString,
  IdentifierAndReference,
  Period,
} from '../../data-types/index.ts'

const endpointJsonSchema = {
  type: 'object',
  title: 'Endpoint',
  description:
    'The technical details of an endpoint that can be used for electronic services, such as for web services providing XDS.b or a REST endpoint for another FHIR server.',
  required: ['resourceType', 'status', 'connectionType', 'payloadType', 'address'],
  properties: {
    resourceType: { type: 'string', enum: ['Endpoint'] },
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
      description: 'Identifies this endpoint across multiple systems.',
    },
    status: {
      type: 'string',
      enum: ['active', 'suspended', 'error', 'off', 'entered-in-error', 'test'],
      description: 'The status of the endpoint.',
    },
    connectionType: {
      type: 'object',
      description: 'Protocol/Profile/Standard to be used with this endpoint connection.',
    },
    name: { type: 'string', description: 'A name that this endpoint can be identified by.' },
    managingOrganization: {
      type: 'object',
      description:
        'Organization that manages this endpoint (might not be the organization that exposes the endpoint).',
    },
    contact: {
      type: 'array',
      items: { type: 'object' },
      description: 'Contact details for source (e.g. troubleshooting).',
    },
    period: {
      type: 'object',
      description: 'Interval the endpoint is expected to be operational.',
    },
    payloadType: {
      type: 'array',
      items: { type: 'object' },
      description:
        'The type of content that may be used at this endpoint (e.g. XDS Discharge summaries).',
    },
    payloadMimeType: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Mimetype to send. If not specified, the content could be anything (including no payload, if the connectionType defined this).',
    },
    address: {
      type: 'string',
      format: 'uri',
      description: 'The technical base address for connecting to this endpoint.',
    },
    header: {
      type: 'array',
      items: { type: 'string' },
      description: 'Usage depends on the channel type.',
    },
  },
} as const

/**
 * FHIR R4 value set for `Endpoint.status` (`EndpointStatus`, a required
 * binding): active | suspended | error | off | entered-in-error | test.
 */
const StatusSchema = Schema.Literal(
  'active',
  'suspended',
  'error',
  'off',
  'entered-in-error',
  'test'
)

const EndpointStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Endpoint') }),
  mutableEncoded(
    StructNoContext({
      ...DomainResource.fields,
      identifier: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.IdentifierSchema))),
        {
          default: (): readonly (typeof IdentifierAndReference.IdentifierSchema.Type)[] => [],
        }
      ),
      status: StatusSchema,
      connectionType: Schema.suspend(() => Coding.Schema),
      name: FhirString.Optional,
      managingOrganization: OrNullAsOptional(
        Schema.suspend(() => IdentifierAndReference.ReferenceSchema)
      ),
      contact: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => ContactPoint.Schema))),
        { default: (): readonly (typeof ContactPoint.Schema.Type)[] => [] }
      ),
      period: OrNullAsOptional(Schema.suspend(() => Period.Schema)),
      // 1..* in R4: a plain (non-optional) array, so it is required on both
      // sides, as `DocumentReference.content` is; `[]` still decodes.
      payloadType: mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
      payloadMimeType: Schema.optionalWith(mutableEncoded(Schema.Array(Code)), {
        default: (): readonly Code[] => [],
      }),
      // R4 `url`, which may be relative to the server's base, so a string, not
      // a `URL`, as `Attachment.url` is.
      address: Datatype.baseSchemas.url,
      header: Schema.optionalWith(mutableEncoded(FhirString.Array), {
        default: (): readonly string[] => [],
      }),
    })
  )
).annotations({ jsonSchema: endpointJsonSchema })

/**
 * Wire schema for a FHIR R4 `Endpoint` — the technical details of a service
 * reached electronically: its `address`, the protocol it speaks
 * (`connectionType`) and the content it carries (`payloadType`,
 * `payloadMimeType`).
 *
 * @remarks
 * `address` keeps the wire string exactly as written, so a launch URL
 * template carrying `{origin}` / `{launch}` placeholders round-trips; it
 * fails decode only when it holds whitespace.
 */
const EndpointSchema: Schema.Schema<typeof EndpointStruct.Type, FhirR4.Endpoint, never> =
  EndpointStruct

/** A decoded `Endpoint` — the type {@link EndpointSchema} produces. */
type Type = typeof EndpointSchema.Type

export { EndpointSchema as Schema, StatusSchema }
export type { Type }
