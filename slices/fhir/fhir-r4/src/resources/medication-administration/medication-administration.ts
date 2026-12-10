import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import {
  Annotation,
  ChoiceElementSet,
  filterForExclusiveChoiceElementSet,
  choiceElementSetPassthroughFields,
  CodeableConcept,
  DomainResource,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import * as MedicationAdministrationDosage from './medication-administration-dosage.ts'
import * as MedicationAdministrationPerformer from './medication-administration-performer.ts'

const medicationAdministrationJsonSchema = {
  type: 'object',
  title: 'MedicationAdministration',
  description:
    'Describes the event of a patient consuming or otherwise being administered a medication. This may be as simple as swallowing a tablet or it may be a long running infusion.',
  required: ['resourceType', 'status', 'subject'],
  properties: {
    resourceType: { type: 'string', enum: ['MedicationAdministration'] },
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
      description: 'External identifier.',
    },
    instantiates: {
      type: 'array',
      items: { type: 'string', format: 'uri' },
      description: 'Instantiates protocol or definition.',
    },
    partOf: {
      type: 'array',
      items: { type: 'object' },
      description: 'Part of referenced event.',
    },
    status: {
      type: 'string',
      enum: [
        'in-progress',
        'not-done',
        'on-hold',
        'completed',
        'entered-in-error',
        'stopped',
        'unknown',
      ],
      description: 'A code specifying the state of the administration.',
    },
    statusReason: {
      type: 'array',
      items: { type: 'object' },
      description: 'Reason administration not performed.',
    },
    category: { type: 'object', description: 'Type of medication usage.' },
    medicationCodeableConcept: { type: 'object', description: 'What was administered.' },
    medicationReference: { type: 'object' },
    subject: { type: 'object', description: 'Who received medication.' },
    context: {
      type: 'object',
      description: 'Encounter or Episode of Care administered as part of.',
    },
    supportingInformation: {
      type: 'array',
      items: { type: 'object' },
      description: 'Additional information to support administration.',
    },
    effectiveDateTime: {
      type: 'string',
      format: 'date-time',
      description: 'Start and end time of administration.',
    },
    effectivePeriod: { type: 'object' },
    performer: {
      type: 'array',
      items: { type: 'object' },
      description: 'Who performed the medication administration and what they did.',
    },
    reasonCode: {
      type: 'array',
      items: { type: 'object' },
      description: 'Reason administration performed.',
    },
    reasonReference: {
      type: 'array',
      items: { type: 'object' },
      description: 'Condition or observation that supports why the medication was administered.',
    },
    request: { type: 'object', description: 'Request administration performed against.' },
    device: {
      type: 'array',
      items: { type: 'object' },
      description: 'Device used to administer.',
    },
    note: {
      type: 'array',
      items: { type: 'object' },
      description: 'Information about the administration.',
    },
    dosage: { type: 'object', description: 'Details of how medication was taken.' },
    eventHistory: {
      type: 'array',
      items: { type: 'object' },
      description: 'A list of events of interest in the lifecycle.',
    },
  },
} as const

/**
 * FHIR R4 value set for `MedicationAdministration.status`
 * (`medication-admin-status`): in-progress | not-done | on-hold | completed |
 * entered-in-error | stopped | unknown.
 */
const StatusSchema = Schema.Literal(
  'in-progress',
  'not-done',
  'on-hold',
  'completed',
  'entered-in-error',
  'stopped',
  'unknown'
)

const referenceArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
  { default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [] }
)

const codeableConceptArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
  { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
)

const MedicationAdministrationStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('MedicationAdministration') }),
  mutableEncoded(
    StructNoContext({
      ...DomainResource.fields,
      identifier: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.IdentifierSchema))),
        {
          default: (): readonly (typeof IdentifierAndReference.IdentifierSchema.Type)[] => [],
        }
      ),
      instantiates: Schema.optionalWith(mutableEncoded(Schema.Array(Schema.String)), {
        default: (): readonly string[] => [],
      }),
      partOf: referenceArray,
      status: StatusSchema,
      statusReason: codeableConceptArray,
      category: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      ...choiceElementSetPassthroughFields(
        'medication',
        ChoiceElementSet.FhirR4SetChoices['MedicationAdministration.medication[x]']
      ),
      subject: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
      context: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      supportingInformation: referenceArray,
      ...choiceElementSetPassthroughFields(
        'effective',
        ChoiceElementSet.FhirR4SetChoices['MedicationAdministration.effective[x]']
      ),
      performer: Schema.optionalWith(
        mutableEncoded(Schema.Array(MedicationAdministrationPerformer.Schema)),
        { default: (): readonly (typeof MedicationAdministrationPerformer.Schema.Type)[] => [] }
      ),
      reasonCode: codeableConceptArray,
      reasonReference: referenceArray,
      request: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      device: referenceArray,
      note: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Annotation.Schema))),
        { default: (): readonly (typeof Annotation.Schema.Type)[] => [] }
      ),
      dosage: OrNullAsOptional(MedicationAdministrationDosage.Schema),
      eventHistory: referenceArray,
    })
  )
)
  .pipe(
    filterForExclusiveChoiceElementSet(
      'medication',
      ChoiceElementSet.FhirR4SetChoices['MedicationAdministration.medication[x]']
    ),
    filterForExclusiveChoiceElementSet(
      'effective',
      ChoiceElementSet.FhirR4SetChoices['MedicationAdministration.effective[x]']
    )
  )
  .annotations({ jsonSchema: medicationAdministrationJsonSchema })

/**
 * Wire schema for a FHIR R4 `MedicationAdministration` — one dose of a
 * medication given to or taken by a patient, from a swallowed tablet to a
 * long-running infusion.
 *
 * @remarks
 * `medication[x]` and `effective[x]` each allow at most one populated slot;
 * both are 1..1 in the spec but not required here.
 */
const MedicationAdministrationSchema: Schema.Schema<
  typeof MedicationAdministrationStruct.Type,
  FhirR4.MedicationAdministration,
  never
> = MedicationAdministrationStruct

/** A decoded `MedicationAdministration` — the type {@link MedicationAdministrationSchema} produces. */
type Type = typeof MedicationAdministrationSchema.Type

export { MedicationAdministrationSchema as Schema, StatusSchema }
export type { Type }
