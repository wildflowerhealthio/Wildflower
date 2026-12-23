import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import {
  Address,
  CodeableConcept,
  Coding,
  ContactPoint,
  DomainResource,
  FhirString,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import * as LocationHoursOfOperation from './location-hours-of-operation.ts'
import * as LocationPosition from './location-position.ts'

const locationJsonSchema = {
  type: 'object',
  title: 'Location',
  description:
    'Details and position information for a physical place where services are provided and resources and participants may be stored, found, contained, or accommodated.',
  required: ['resourceType'],
  properties: {
    resourceType: { type: 'string', enum: ['Location'] },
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
      description: 'Unique code or number identifying the location to its users.',
    },
    status: {
      type: 'string',
      enum: ['active', 'suspended', 'inactive'],
      description: 'The status property covers the general availability of the resource.',
    },
    operationalStatus: {
      type: 'object',
      description: 'The operational status of the location (typically only for a bed/room).',
    },
    name: { type: 'string', description: 'Name of the location as used by humans.' },
    alias: {
      type: 'array',
      items: { type: 'string' },
      description:
        'A list of alternate names that the location is known as, or was known as, in the past.',
    },
    description: {
      type: 'string',
      description:
        'Additional details about the location that could be displayed as further information to identify the location beyond its name.',
    },
    mode: {
      type: 'string',
      enum: ['instance', 'kind'],
      description:
        'Indicates whether a resource instance represents a specific location or a class of locations.',
    },
    type: {
      type: 'array',
      items: { type: 'object' },
      description: 'Indicates the type of function performed at the location.',
    },
    telecom: {
      type: 'array',
      items: { type: 'object' },
      description: 'The contact details of communication devices available at the location.',
    },
    address: { type: 'object', description: 'Physical location.' },
    physicalType: {
      type: 'object',
      description: 'Physical form of the location, e.g. building, room, vehicle, road.',
    },
    position: {
      type: 'object',
      description: 'The absolute geographic location of the Location, on the WGS84 datum.',
    },
    managingOrganization: {
      type: 'object',
      description: 'The organization responsible for the provisioning and upkeep of the location.',
    },
    partOf: {
      type: 'object',
      description: 'Another Location of which this Location is physically a part of.',
    },
    hoursOfOperation: {
      type: 'array',
      items: { type: 'object' },
      description: 'What days/times during a week is this location usually open.',
    },
    availabilityExceptions: {
      type: 'string',
      description:
        "A description of when the location's opening hours are different to normal, e.g. public holiday availability.",
    },
    endpoint: {
      type: 'array',
      items: { type: 'object' },
      description: 'Technical endpoints providing access to services operated for the location.',
    },
  },
} as const

/** FHIR R4 value set for `Location.status` (`location-status`): active | suspended | inactive. */
const StatusSchema = Schema.Literal('active', 'suspended', 'inactive')

/** FHIR R4 value set for `Location.mode` (`location-mode`): instance | kind. */
const ModeSchema = Schema.Literal('instance', 'kind')

const LocationStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Location') }),
  mutableEncoded(
    StructNoContext({
      ...DomainResource.fields,
      identifier: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.IdentifierSchema))),
        {
          default: (): readonly (typeof IdentifierAndReference.IdentifierSchema.Type)[] => [],
        }
      ),
      status: OrNullAsOptional(StatusSchema),
      operationalStatus: OrNullAsOptional(Schema.suspend(() => Coding.Schema)),
      name: FhirString.Optional,
      alias: Schema.optionalWith(mutableEncoded(FhirString.Array), {
        default: (): readonly string[] => [],
      }),
      description: FhirString.Optional,
      mode: OrNullAsOptional(ModeSchema),
      type: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
        { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
      ),
      telecom: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => ContactPoint.Schema))),
        { default: (): readonly (typeof ContactPoint.Schema.Type)[] => [] }
      ),
      address: OrNullAsOptional(Schema.suspend(() => Address.Schema)),
      physicalType: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      position: OrNullAsOptional(LocationPosition.Schema),
      managingOrganization: OrNullAsOptional(
        Schema.suspend(() => IdentifierAndReference.ReferenceSchema)
      ),
      partOf: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      hoursOfOperation: Schema.optionalWith(
        mutableEncoded(Schema.Array(LocationHoursOfOperation.Schema)),
        { default: (): readonly (typeof LocationHoursOfOperation.Schema.Type)[] => [] }
      ),
      availabilityExceptions: FhirString.Optional,
      endpoint: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
        { default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [] }
      ),
    })
  )
).annotations({ jsonSchema: locationJsonSchema })

/**
 * Wire schema for a FHIR R4 `Location` — a physical place care is given or
 * goods are handed over at: the pharmacy store a prescription is dispensed
 * from, a lab's collection site, a clinic.
 *
 * @remarks
 * No element is required beyond `resourceType`; within `position`,
 * `longitude` and `latitude` are. `status`, `mode` and
 * `hoursOfOperation.daysOfWeek` are narrowed to their R4 value sets.
 */
const LocationSchema: Schema.Schema<typeof LocationStruct.Type, FhirR4.Location, never> =
  LocationStruct

/** A decoded `Location` — the type {@link LocationSchema} produces. */
type Type = typeof LocationSchema.Type

export { LocationSchema as Schema, ModeSchema, StatusSchema }
export type { Type }
