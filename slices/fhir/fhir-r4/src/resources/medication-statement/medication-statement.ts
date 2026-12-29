import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import {
  Annotation,
  ChoiceElementSet,
  filterForExclusiveChoiceElementSet,
  choiceElementSetPassthroughFields,
  CodeableConcept,
  Dosage,
  DomainResource,
  IdentifierAndReference,
} from '../../data-types/index.ts'

const medicationStatementJsonSchema = {
  type: 'object',
  title: 'MedicationStatement',
  description:
    'A record of a medication that is being consumed by a patient. The medication may be taken now, in the past or in the future, as reported by the patient, a relative or a clinician.',
  required: ['resourceType', 'status', 'subject'],
  properties: {
    resourceType: { type: 'string', enum: ['MedicationStatement'] },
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
    basedOn: {
      type: 'array',
      items: { type: 'object' },
      description: 'Fulfils plan, proposal or order.',
    },
    partOf: {
      type: 'array',
      items: { type: 'object' },
      description: 'Part of referenced event.',
    },
    status: {
      type: 'string',
      enum: [
        'active',
        'completed',
        'entered-in-error',
        'intended',
        'stopped',
        'on-hold',
        'unknown',
        'not-taken',
      ],
      description: 'The state of the intake, as the patient or other source judges it.',
    },
    statusReason: {
      type: 'array',
      items: { type: 'object' },
      description: 'Reason for current status.',
    },
    category: {
      type: 'object',
      description: 'Type of medication usage.',
    },
    medicationCodeableConcept: {
      type: 'object',
      description: 'What medication was taken.',
    },
    medicationReference: { type: 'object' },
    subject: {
      type: 'object',
      description: 'Who is/was taking the medication.',
    },
    context: {
      type: 'object',
      description: 'Encounter / Episode associated with MedicationStatement.',
    },
    effectiveDateTime: {
      type: 'string',
      format: 'date-time',
      description: 'The date/time or interval when the medication is/was/will be taken.',
    },
    effectivePeriod: { type: 'object' },
    dateAsserted: {
      type: 'string',
      format: 'date-time',
      description: 'When the statement was asserted.',
    },
    informationSource: {
      type: 'object',
      description:
        'Person or organization that provided the information about the taking of this medication.',
    },
    derivedFrom: {
      type: 'array',
      items: { type: 'object' },
      description: 'Additional supporting information.',
    },
    reasonCode: {
      type: 'array',
      items: { type: 'object' },
      description: 'Reason for why the medication is being/was taken.',
    },
    reasonReference: {
      type: 'array',
      items: { type: 'object' },
      description: 'Condition or observation that supports why the medication is being/was taken.',
    },
    note: {
      type: 'array',
      items: { type: 'object' },
      description: 'Further information about the statement.',
    },
    dosage: {
      type: 'array',
      items: { type: 'object' },
      description: 'Details of how medication is/was taken or should be taken.',
    },
  },
} as const

/**
 * FHIR R4 value set for `MedicationStatement.status`: active | completed |
 * entered-in-error | intended | stopped | on-hold | unknown | not-taken.
 */
const StatusSchema = Schema.Literal(
  'active',
  'completed',
  'entered-in-error',
  'intended',
  'stopped',
  'on-hold',
  'unknown',
  'not-taken'
)

const referenceArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
  { default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [] }
)

const codeableConceptArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
  { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
)

const MedicationStatementStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('MedicationStatement') }),
  mutableEncoded(
    StructNoContext({
      ...DomainResource.fields,
      identifier: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.IdentifierSchema))),
        {
          default: (): readonly (typeof IdentifierAndReference.IdentifierSchema.Type)[] => [],
        }
      ),
      basedOn: referenceArray,
      partOf: referenceArray,
      status: StatusSchema,
      statusReason: codeableConceptArray,
      category: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      ...choiceElementSetPassthroughFields(
        'medication',
        ChoiceElementSet.FhirR4SetChoices['MedicationStatement.medication[x]']
      ),
      subject: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
      context: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      ...choiceElementSetPassthroughFields(
        'effective',
        ChoiceElementSet.FhirR4SetChoices['MedicationStatement.effective[x]']
      ),
      dateAsserted: OrNullAsOptional(DateTimeSchema),
      informationSource: OrNullAsOptional(
        Schema.suspend(() => IdentifierAndReference.ReferenceSchema)
      ),
      derivedFrom: referenceArray,
      reasonCode: codeableConceptArray,
      reasonReference: referenceArray,
      note: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Annotation.Schema))),
        { default: (): readonly (typeof Annotation.Schema.Type)[] => [] }
      ),
      dosage: Schema.optionalWith(mutableEncoded(Schema.Array(Dosage.Schema)), {
        default: (): readonly (typeof Dosage.Schema.Type)[] => [],
      }),
    })
  )
)
  .pipe(
    filterForExclusiveChoiceElementSet(
      'medication',
      ChoiceElementSet.FhirR4SetChoices['MedicationStatement.medication[x]']
    ),
    filterForExclusiveChoiceElementSet(
      'effective',
      ChoiceElementSet.FhirR4SetChoices['MedicationStatement.effective[x]']
    )
  )
  .annotations({ jsonSchema: medicationStatementJsonSchema })

/**
 * Wire schema for a FHIR R4 `MedicationStatement` — a medication a patient
 * is taking, has taken or will take, as someone reports it, prescribed or not
 * (an over-the-counter drug or a supplement included).
 *
 * @remarks
 * `medication[x]` and `effective[x]` each allow at most one populated slot;
 * `medication[x]` is 1..1 in the spec but not required here.
 */
const MedicationStatementSchema: Schema.Schema<
  typeof MedicationStatementStruct.Type,
  FhirR4.MedicationStatement,
  never
> = MedicationStatementStruct

/** A decoded `MedicationStatement` — the type {@link MedicationStatementSchema} produces. */
type Type = typeof MedicationStatementSchema.Type

export { MedicationStatementSchema as Schema, StatusSchema }
export type { Type }
