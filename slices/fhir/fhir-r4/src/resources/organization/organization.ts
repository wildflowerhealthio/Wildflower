import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import * as FhirString from '../../data-types/base/fhir-string.ts'
import {
  Address,
  CodeableConcept,
  ContactPoint,
  DomainResource,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import * as OrganizationContact from './organization-contact.ts'

const organizationJsonSchema = {
  type: 'object',
  title: 'Organization',
  description:
    'A formally or informally recognized grouping of people or organizations formed for the purpose of achieving some form of collective action.',
  required: ['resourceType'],
  properties: {
    resourceType: { type: 'string', enum: ['Organization'] },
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
      description: 'Identifier for the organization that is used to identify it across systems.',
    },
    active: {
      type: 'boolean',
      description: "Whether the organization's record is still in active use.",
    },
    type: {
      type: 'array',
      items: { type: 'object' },
      description: 'The kind(s) of organization that this is.',
    },
    name: { type: 'string', description: 'Name used for the organization.' },
    alias: {
      type: 'array',
      items: { type: 'string' },
      description:
        'A list of alternate names that the organization is known as, or was known as in the past.',
    },
    telecom: {
      type: 'array',
      items: { type: 'object' },
      description: 'A contact detail for the organization.',
    },
    address: {
      type: 'array',
      items: { type: 'object' },
      description: 'An address for the organization.',
    },
    partOf: {
      type: 'object',
      description: 'The organization of which this organization forms a part.',
    },
    contact: {
      type: 'array',
      items: { type: 'object' },
      description: 'Contact for the organization for a certain purpose.',
    },
    endpoint: {
      type: 'array',
      items: { type: 'object' },
      description:
        'Technical endpoints providing access to services operated for the organization.',
    },
  },
} as const

const OrganizationStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Organization') }),
  mutableEncoded(
    StructNoContext({
      ...DomainResource.fields,
      identifier: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.IdentifierSchema))),
        {
          default: (): readonly (typeof IdentifierAndReference.IdentifierSchema.Type)[] => [],
        }
      ),
      active: OrNullAsOptional(Schema.Boolean),
      type: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
        { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
      ),
      name: FhirString.Optional,
      alias: Schema.optionalWith(mutableEncoded(FhirString.Array), {
        default: (): readonly string[] => [],
      }),
      telecom: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => ContactPoint.Schema))),
        { default: (): readonly (typeof ContactPoint.Schema.Type)[] => [] }
      ),
      address: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Address.Schema))),
        { default: (): readonly (typeof Address.Schema.Type)[] => [] }
      ),
      partOf: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      contact: Schema.optionalWith(mutableEncoded(Schema.Array(OrganizationContact.Schema)), {
        default: (): readonly (typeof OrganizationContact.Schema.Type)[] => [],
      }),
      endpoint: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
        { default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [] }
      ),
    })
  )
).annotations({ jsonSchema: organizationJsonSchema })

/**
 * Wire schema for a FHIR R4 `Organization` — a group of people acting
 * together: a pharmacy, a lab, a clinic, an insurer, or a department of one.
 *
 * @remarks
 * No element is required beyond `resourceType`. The spec's `org-1` invariant
 * (a name or an identifier) is not enforced; see the Client Capabilities
 * Reference.
 */
const OrganizationSchema: Schema.Schema<
  typeof OrganizationStruct.Type,
  FhirR4.Organization,
  never
> = OrganizationStruct

/** A decoded `Organization` — the type {@link OrganizationSchema} produces. */
type Type = typeof OrganizationSchema.Type

export { OrganizationSchema as Schema }
export type { Type }
