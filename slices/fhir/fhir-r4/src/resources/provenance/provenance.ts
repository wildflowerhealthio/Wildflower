import { Schema } from 'effect'

import {
  OrNullAsOptional,
  PermissivePassthrough,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { InstantSchema } from '../../data-types/base/primitives.ts'
import {
  ChoiceElementSet,
  filterForExclusiveChoiceElementSet,
  choiceElementSetPassthroughFields,
  CodeableConcept,
  DomainResource,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import * as ProvenanceAgent from './provenance-agent.ts'
import * as ProvenanceEntity from './provenance-entity.ts'

const provenanceJsonSchema = {
  type: 'object',
  title: 'Provenance',
  description:
    'Provenance of a resource is a record that describes entities and processes involved in producing and delivering or otherwise influencing that resource.',
  required: ['resourceType', 'target', 'recorded', 'agent'],
  properties: {
    resourceType: { type: 'string', enum: ['Provenance'] },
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
    target: {
      type: 'array',
      items: { type: 'object' },
      minItems: 1,
      description: 'Target Reference(s) (usually version specific).',
    },
    occurredPeriod: { type: 'object' },
    occurredDateTime: { type: 'string', format: 'date-time' },
    recorded: {
      type: 'string',
      format: 'date-time',
      description: 'When the activity was recorded / updated.',
    },
    policy: {
      type: 'array',
      items: { type: 'string', format: 'uri' },
      description: 'Policy or plan the activity was defined by.',
    },
    location: { type: 'object', description: 'Where the activity occurred, if relevant.' },
    reason: {
      type: 'array',
      items: { type: 'object' },
      description: 'Reason the activity is occurring.',
    },
    activity: { type: 'object', description: 'Activity that occurred.' },
    agent: {
      type: 'array',
      items: { type: 'object' },
      minItems: 1,
      description: 'Actor involved.',
    },
    entity: {
      type: 'array',
      items: { type: 'object' },
      description: 'An entity used in this activity.',
    },
    signature: {
      type: 'array',
      items: { type: 'object' },
      description: 'Signature on target.',
    },
  },
} as const

const ProvenanceStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Provenance') }),
  mutableEncoded(
    StructNoContext({
      ...DomainResource.fields,
      target: mutableEncoded(
        Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))
      ),
      ...choiceElementSetPassthroughFields(
        'occurred',
        ChoiceElementSet.FhirR4SetChoices['Provenance.occurred[x]']
      ),
      recorded: InstantSchema,
      policy: Schema.optionalWith(mutableEncoded(Schema.Array(Schema.String)), {
        default: (): readonly string[] => [],
      }),
      location: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      reason: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
        { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
      ),
      activity: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      agent: mutableEncoded(Schema.Array(ProvenanceAgent.Schema)),
      entity: Schema.optionalWith(mutableEncoded(Schema.Array(ProvenanceEntity.Schema)), {
        default: (): readonly (typeof ProvenanceEntity.Schema.Type)[] => [],
      }),
      signature: Schema.optionalWith(mutableEncoded(Schema.Array(PermissivePassthrough)), {
        default: (): readonly unknown[] => [],
      }),
    })
  )
)
  .pipe(
    filterForExclusiveChoiceElementSet(
      'occurred',
      ChoiceElementSet.FhirR4SetChoices['Provenance.occurred[x]']
    )
  )
  .annotations({ jsonSchema: provenanceJsonSchema })

/**
 * Wire schema for a FHIR R4 `Provenance` — where one or more records came
 * from: the activity that made or changed them, when it was recorded, who
 * took part, and the entities it used.
 *
 * @remarks
 * A record about other records rather than about a patient: `target` names
 * them, any resource type, and there is no `subject`. `occurred[x]` allows
 * at most one populated slot. `agent` and `entity` are typed through
 * {@link ProvenanceAgent.Schema} and {@link ProvenanceEntity.Schema};
 * `signature` passes through as JSON, since the `Signature` datatype is not
 * modelled.
 */
const ProvenanceSchema: Schema.Schema<typeof ProvenanceStruct.Type, FhirR4.Provenance, never> =
  ProvenanceStruct

/** A decoded `Provenance` — the type {@link ProvenanceSchema} produces. */
type Type = typeof ProvenanceSchema.Type

export { ProvenanceSchema as Schema }
export type { Type }
