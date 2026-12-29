import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { DateSchema, DateTimeSchema } from '../../data-types/base/primitives.ts'
import {
  Annotation,
  ChoiceElementSet,
  filterForExclusiveChoiceElementSet,
  choiceElementSetPassthroughFields,
  CodeableConcept,
  DomainResource,
  FhirString,
  IdentifierAndReference,
  Quantity,
} from '../../data-types/index.ts'
import * as ImmunizationEducation from './immunization-education.ts'
import * as ImmunizationPerformer from './immunization-performer.ts'
import * as ImmunizationProtocolApplied from './immunization-protocol-applied.ts'
import * as ImmunizationReaction from './immunization-reaction.ts'

const immunizationJsonSchema = {
  type: 'object',
  title: 'Immunization',
  description:
    'Describes the event of a patient being administered a vaccine or a record of an immunization as reported by a patient, a clinician or another party.',
  required: ['resourceType', 'status', 'vaccineCode', 'patient'],
  properties: {
    resourceType: { type: 'string', enum: ['Immunization'] },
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
      description: 'Business identifier.',
    },
    status: {
      type: 'string',
      enum: ['completed', 'entered-in-error', 'not-done'],
      description: 'Indicates the current status of the immunization event.',
    },
    statusReason: { type: 'object', description: 'Reason not done.' },
    vaccineCode: { type: 'object', description: 'Vaccine product administered.' },
    patient: { type: 'object', description: 'Who was immunized.' },
    encounter: { type: 'object', description: 'Encounter immunization was part of.' },
    occurrenceDateTime: { type: 'string', format: 'date-time' },
    occurrenceString: { type: 'string' },
    recorded: {
      type: 'string',
      format: 'date-time',
      description: "When the immunization was first captured in the subject's record.",
    },
    primarySource: {
      type: 'boolean',
      description: 'Indicates context the data was recorded in.',
    },
    reportOrigin: {
      type: 'object',
      description: 'Indicates the source of a secondarily reported record.',
    },
    location: { type: 'object', description: 'Where immunization occurred.' },
    manufacturer: { type: 'object', description: 'Vaccine manufacturer.' },
    lotNumber: { type: 'string', description: 'Vaccine lot number.' },
    expirationDate: { type: 'string', format: 'date', description: 'Vaccine expiration date.' },
    site: { type: 'object', description: 'Body site vaccine was administered.' },
    route: { type: 'object', description: 'How vaccine entered body.' },
    doseQuantity: { type: 'object', description: 'Amount of vaccine administered.' },
    performer: {
      type: 'array',
      items: { type: 'object' },
      description: 'Who performed event.',
    },
    note: {
      type: 'array',
      items: { type: 'object' },
      description: 'Additional immunization notes.',
    },
    reasonCode: {
      type: 'array',
      items: { type: 'object' },
      description: 'Why immunization occurred.',
    },
    reasonReference: {
      type: 'array',
      items: { type: 'object' },
      description: 'Why immunization occurred.',
    },
    isSubpotent: { type: 'boolean', description: 'Dose potency.' },
    subpotentReason: {
      type: 'array',
      items: { type: 'object' },
      description: 'Reason for being subpotent.',
    },
    education: {
      type: 'array',
      items: { type: 'object' },
      description: 'Educational material presented to patient.',
    },
    programEligibility: {
      type: 'array',
      items: { type: 'object' },
      description: 'Patient eligibility for a vaccination program.',
    },
    fundingSource: { type: 'object', description: 'Funding source for the vaccine.' },
    reaction: {
      type: 'array',
      items: { type: 'object' },
      description: 'Details of a reaction that follows immunization.',
    },
    protocolApplied: {
      type: 'array',
      items: { type: 'object' },
      description: 'Protocol followed by the provider.',
    },
  },
} as const

/**
 * FHIR R4 value set for `Immunization.status` (the `immunization-status`
 * binding): completed | entered-in-error | not-done.
 */
const StatusSchema = Schema.Literal('completed', 'entered-in-error', 'not-done')

const referenceArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
  { default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [] }
)

const codeableConceptArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
  { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
)

const ImmunizationStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Immunization') }),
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
      statusReason: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      vaccineCode: Schema.suspend(() => CodeableConcept.Schema),
      patient: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
      encounter: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      ...choiceElementSetPassthroughFields(
        'occurrence',
        ChoiceElementSet.FhirR4SetChoices['Immunization.occurrence[x]']
      ),
      recorded: OrNullAsOptional(DateTimeSchema),
      primarySource: OrNullAsOptional(Schema.Boolean),
      reportOrigin: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      location: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      manufacturer: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      lotNumber: FhirString.Optional,
      expirationDate: OrNullAsOptional(DateSchema),
      site: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      route: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      doseQuantity: OrNullAsOptional(Schema.suspend(() => Quantity.Schema)),
      performer: Schema.optionalWith(mutableEncoded(Schema.Array(ImmunizationPerformer.Schema)), {
        default: (): readonly (typeof ImmunizationPerformer.Schema.Type)[] => [],
      }),
      note: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Annotation.Schema))),
        { default: (): readonly (typeof Annotation.Schema.Type)[] => [] }
      ),
      reasonCode: codeableConceptArray,
      reasonReference: referenceArray,
      isSubpotent: OrNullAsOptional(Schema.Boolean),
      subpotentReason: codeableConceptArray,
      education: Schema.optionalWith(mutableEncoded(Schema.Array(ImmunizationEducation.Schema)), {
        default: (): readonly (typeof ImmunizationEducation.Schema.Type)[] => [],
      }),
      programEligibility: codeableConceptArray,
      fundingSource: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      reaction: Schema.optionalWith(mutableEncoded(Schema.Array(ImmunizationReaction.Schema)), {
        default: (): readonly (typeof ImmunizationReaction.Schema.Type)[] => [],
      }),
      protocolApplied: Schema.optionalWith(
        mutableEncoded(Schema.Array(ImmunizationProtocolApplied.Schema)),
        { default: (): readonly (typeof ImmunizationProtocolApplied.Schema.Type)[] => [] }
      ),
    })
  )
)
  .pipe(
    filterForExclusiveChoiceElementSet(
      'occurrence',
      ChoiceElementSet.FhirR4SetChoices['Immunization.occurrence[x]']
    )
  )
  .annotations({ jsonSchema: immunizationJsonSchema })

/**
 * Wire schema for a FHIR R4 `Immunization` — a vaccine given to a patient,
 * or reported as given, or recorded as not given.
 *
 * @remarks
 * The patient is `patient`, not `subject`. `occurrence[x]` (dateTime | string)
 * allows at most one populated slot; it is 1..1 in the spec but not required
 * here, as no required choice element is. `performer`, `education`,
 * `reaction` and `protocolApplied` are typed through their own backbone
 * schemas.
 */
const ImmunizationSchema: Schema.Schema<
  typeof ImmunizationStruct.Type,
  FhirR4.Immunization,
  never
> = ImmunizationStruct

/** A decoded `Immunization` — the type {@link ImmunizationSchema} produces. */
type Type = typeof ImmunizationSchema.Type

export { ImmunizationSchema as Schema, StatusSchema }
export type { Type }
