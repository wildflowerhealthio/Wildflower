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
  ChoiceElementSet,
  choiceElementSetPassthroughFields,
  CodeableConcept,
  DomainResource,
  filterForExclusiveChoiceElementSet,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import * as AllergyIntoleranceReaction from './allergy-intolerance-reaction.ts'

const allergyIntoleranceJsonSchema = {
  type: 'object',
  title: 'AllergyIntolerance',
  description:
    'Risk of harmful or undesirable, physiological response which is unique to an individual and associated with exposure to a substance.',
  required: ['resourceType', 'patient'],
  properties: {
    resourceType: { type: 'string', enum: ['AllergyIntolerance'] },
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
      description: 'External ids for this item.',
    },
    clinicalStatus: {
      type: 'object',
      description: 'active | inactive | resolved',
    },
    verificationStatus: {
      type: 'object',
      description: 'unconfirmed | confirmed | refuted | entered-in-error',
    },
    type: {
      type: 'string',
      enum: ['allergy', 'intolerance'],
      description:
        'Identification of the underlying physiological mechanism for the reaction risk.',
    },
    category: {
      type: 'array',
      items: { type: 'string', enum: ['food', 'medication', 'environment', 'biologic'] },
      description: 'Category of the identified substance.',
    },
    criticality: {
      type: 'string',
      enum: ['low', 'high', 'unable-to-assess'],
      description: 'Estimate of the potential clinical harm, or seriousness, of the reaction.',
    },
    code: {
      type: 'object',
      description: 'Code that identifies the allergy or intolerance.',
    },
    patient: {
      type: 'object',
      description: 'Who the sensitivity is for.',
    },
    encounter: {
      type: 'object',
      description: 'Encounter when the allergy or intolerance was asserted.',
    },
    onsetDateTime: { type: 'string', format: 'date-time' },
    onsetAge: { type: 'object' },
    onsetPeriod: { type: 'object' },
    onsetRange: { type: 'object' },
    onsetString: { type: 'string' },
    recordedDate: {
      type: 'string',
      format: 'date-time',
      description: 'Date first version of the resource instance was recorded.',
    },
    recorder: { type: 'object', description: 'Who recorded the sensitivity.' },
    asserter: { type: 'object', description: 'Source of the information about the allergy.' },
    lastOccurrence: {
      type: 'string',
      format: 'date-time',
      description: 'Date(/time) of last known occurrence of a reaction.',
    },
    note: {
      type: 'array',
      items: { type: 'object' },
      description: 'Additional text not captured in other fields.',
    },
    reaction: {
      type: 'array',
      items: { type: 'object' },
      description: 'Adverse Reaction Events linked to exposure to substance.',
    },
  },
} as const

/**
 * FHIR R4 value set for `AllergyIntolerance.type` (the
 * `allergy-intolerance-type` binding): allergy | intolerance.
 */
const TypeSchema = Schema.Literal('allergy', 'intolerance')

/**
 * FHIR R4 value set for `AllergyIntolerance.category` (the
 * `allergy-intolerance-category` binding): food | medication | environment |
 * biologic.
 */
const CategorySchema = Schema.Literal('food', 'medication', 'environment', 'biologic')

/**
 * FHIR R4 value set for `AllergyIntolerance.criticality` (the
 * `allergy-intolerance-criticality` binding): low | high | unable-to-assess.
 */
const CriticalitySchema = Schema.Literal('low', 'high', 'unable-to-assess')

const AllergyIntoleranceStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('AllergyIntolerance') }),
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
      clinicalStatus: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      verificationStatus: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      type: OrNullAsOptional(TypeSchema),
      category: Schema.optionalWith(mutableEncoded(Schema.Array(CategorySchema)), {
        default: (): readonly (typeof CategorySchema.Type)[] => [],
      }),
      criticality: OrNullAsOptional(CriticalitySchema),
      code: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      patient: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
      encounter: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      ...choiceElementSetPassthroughFields(
        'onset',
        ChoiceElementSet.FhirR4SetChoices['AllergyIntolerance.onset[x]']
      ),
      recordedDate: OrNullAsOptional(DateTimeSchema),
      recorder: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      asserter: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      lastOccurrence: OrNullAsOptional(DateTimeSchema),
      note: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Annotation.Schema))),
        { default: (): readonly (typeof Annotation.Schema.Type)[] => [] }
      ),
      reaction: Schema.optionalWith(
        mutableEncoded(Schema.Array(AllergyIntoleranceReaction.Schema)),
        { default: (): readonly (typeof AllergyIntoleranceReaction.Schema.Type)[] => [] }
      ),
    })
  )
)
  .pipe(
    filterForExclusiveChoiceElementSet(
      'onset',
      ChoiceElementSet.FhirR4SetChoices['AllergyIntolerance.onset[x]']
    )
  )
  .annotations({ jsonSchema: allergyIntoleranceJsonSchema })

/**
 * Wire schema for a FHIR R4 `AllergyIntolerance` — a patient's risk of a
 * harmful reaction to a substance, and the reactions they have had to it.
 *
 * @remarks
 * The patient is named as `patient`, not `subject`. `onset[x]` allows at most
 * one populated slot; `reaction` is typed through
 * {@link AllergyIntoleranceReaction.Schema}.
 */
const AllergyIntoleranceSchema: Schema.Schema<
  typeof AllergyIntoleranceStruct.Type,
  FhirR4.AllergyIntolerance,
  never
> = AllergyIntoleranceStruct

/** A decoded `AllergyIntolerance` — the type {@link AllergyIntoleranceSchema} produces. */
type Type = typeof AllergyIntoleranceSchema.Type

export { AllergyIntoleranceSchema as Schema, CategorySchema, CriticalitySchema, TypeSchema }
export type { Type }
