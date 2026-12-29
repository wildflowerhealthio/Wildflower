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
import * as ConditionEvidence from './condition-evidence.ts'
import * as ConditionStage from './condition-stage.ts'

const conditionJsonSchema = {
  type: 'object',
  title: 'Condition',
  description:
    'A clinical condition, problem, diagnosis, or other event, situation, issue, or clinical concept that has risen to a level of concern.',
  required: ['resourceType', 'subject'],
  properties: {
    resourceType: { type: 'string', enum: ['Condition'] },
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
      description: 'External Ids for this condition.',
    },
    clinicalStatus: {
      type: 'object',
      description:
        'active | recurrence | relapse | inactive | remission | resolved (condition-clinical).',
    },
    verificationStatus: {
      type: 'object',
      description:
        'unconfirmed | provisional | differential | confirmed | refuted | entered-in-error (condition-ver-status).',
    },
    category: {
      type: 'array',
      items: { type: 'object' },
      description: 'problem-list-item | encounter-diagnosis.',
    },
    severity: { type: 'object', description: 'Subjective severity of condition.' },
    code: { type: 'object', description: 'Identification of the condition, problem or diagnosis.' },
    bodySite: {
      type: 'array',
      items: { type: 'object' },
      description: 'Anatomical location, if relevant.',
    },
    subject: { type: 'object', description: 'Who has the condition?' },
    encounter: {
      type: 'object',
      description: 'Encounter created as part of.',
    },
    onsetDateTime: { type: 'string', format: 'date-time' },
    onsetAge: { type: 'object' },
    onsetPeriod: { type: 'object' },
    onsetRange: { type: 'object' },
    onsetString: { type: 'string' },
    abatementDateTime: { type: 'string', format: 'date-time' },
    abatementAge: { type: 'object' },
    abatementPeriod: { type: 'object' },
    abatementRange: { type: 'object' },
    abatementString: { type: 'string' },
    recordedDate: {
      type: 'string',
      format: 'date-time',
      description: 'Date record was first recorded.',
    },
    recorder: { type: 'object', description: 'Who recorded the condition.' },
    asserter: { type: 'object', description: 'Person who asserts this condition.' },
    stage: {
      type: 'array',
      items: { type: 'object' },
      description: 'Stage/grade, usually assessed formally.',
    },
    evidence: {
      type: 'array',
      items: { type: 'object' },
      description: 'Supporting evidence.',
    },
    note: {
      type: 'array',
      items: { type: 'object' },
      description: 'Additional information about the Condition.',
    },
  },
} as const

const codeableConceptArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
  { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
)

const ConditionStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Condition') }),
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
      category: codeableConceptArray,
      severity: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      code: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      bodySite: codeableConceptArray,
      subject: Schema.suspend(() => IdentifierAndReference.ReferenceSchema),
      encounter: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      ...choiceElementSetPassthroughFields(
        'onset',
        ChoiceElementSet.FhirR4SetChoices['Condition.onset[x]']
      ),
      ...choiceElementSetPassthroughFields(
        'abatement',
        ChoiceElementSet.FhirR4SetChoices['Condition.abatement[x]']
      ),
      recordedDate: OrNullAsOptional(DateTimeSchema),
      recorder: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      asserter: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      stage: Schema.optionalWith(mutableEncoded(Schema.Array(ConditionStage.Schema)), {
        default: (): readonly (typeof ConditionStage.Schema.Type)[] => [],
      }),
      evidence: Schema.optionalWith(mutableEncoded(Schema.Array(ConditionEvidence.Schema)), {
        default: (): readonly (typeof ConditionEvidence.Schema.Type)[] => [],
      }),
      note: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Annotation.Schema))),
        { default: (): readonly (typeof Annotation.Schema.Type)[] => [] }
      ),
    })
  )
)
  .pipe(
    filterForExclusiveChoiceElementSet(
      'onset',
      ChoiceElementSet.FhirR4SetChoices['Condition.onset[x]']
    ),
    filterForExclusiveChoiceElementSet(
      'abatement',
      ChoiceElementSet.FhirR4SetChoices['Condition.abatement[x]']
    )
  )
  .annotations({ jsonSchema: conditionJsonSchema })

/**
 * Wire schema for a FHIR R4 `Condition` — a problem, diagnosis or other
 * clinical concern about a patient, the entries a problem list is made of.
 *
 * @remarks
 * `onset[x]` and `abatement[x]` each allow at most one populated slot.
 * `clinicalStatus` and `verificationStatus` are plain `CodeableConcept`s:
 * their required bindings and the `con-3`..`con-5` invariants relating them
 * to each other, to `category` and to `abatement[x]` are not enforced. `stage` and `evidence` are typed through
 * {@link ConditionStage.Schema} and {@link ConditionEvidence.Schema}.
 */
const ConditionSchema: Schema.Schema<typeof ConditionStruct.Type, FhirR4.Condition, never> =
  ConditionStruct

/** A decoded `Condition` — the type {@link ConditionSchema} produces. */
type Type = typeof ConditionSchema.Type

export { ConditionSchema as Schema }
export type { Type }
