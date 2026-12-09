import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import {
  ChoiceElementSet,
  filterForExclusiveChoiceElementSet,
  choiceElementSetPassthroughFields,
  CodeableConcept,
  DomainResource,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import '../../data-types/register-all.ts'
import * as ConsentPolicy from './consent-policy.ts'
import * as ConsentProvision from './consent-provision.ts'
import * as ConsentVerification from './consent-verification.ts'

const consentJsonSchema = {
  type: 'object',
  title: 'Consent',
  description:
    "A record of a healthcare consumer's choices, which permits or denies identified recipient(s) or recipient role(s) to perform one or more actions within a given policy context, for specific purposes and periods of time.",
  required: ['resourceType', 'status', 'scope', 'category'],
  properties: {
    resourceType: { type: 'string', enum: ['Consent'] },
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
      description: 'Identifier for this record (external references).',
    },
    status: {
      type: 'string',
      enum: ['draft', 'proposed', 'active', 'rejected', 'inactive', 'entered-in-error'],
      description: 'The current state of this consent.',
    },
    scope: {
      type: 'object',
      description: 'Which of the four areas this resource covers (extensible).',
    },
    category: {
      type: 'array',
      items: { type: 'object' },
      description: 'Classification of the consent statement - for indexing/retrieval.',
    },
    patient: { type: 'object', description: 'Who the consent applies to.' },
    dateTime: {
      type: 'string',
      format: 'date-time',
      description: 'When this Consent was created or indexed.',
    },
    performer: {
      type: 'array',
      items: { type: 'object' },
      description: 'Who is agreeing to the policy and rules.',
    },
    organization: {
      type: 'array',
      items: { type: 'object' },
      description: 'Custodian of the consent.',
    },
    sourceAttachment: { type: 'object' },
    sourceReference: { type: 'object' },
    policy: {
      type: 'array',
      items: { type: 'object' },
      description: 'Policies covered by this consent.',
    },
    policyRule: { type: 'object', description: 'Regulation that this consents to.' },
    verification: {
      type: 'array',
      items: { type: 'object' },
      description: 'Consent Verified by patient or family.',
    },
    provision: {
      type: 'object',
      description: 'Constraints to the base Consent.policyRule.',
    },
  },
} as const

/**
 * FHIR R4 value set for `Consent.status` (the `consent-state-codes`
 * binding): draft | proposed | active | rejected | inactive |
 * entered-in-error.
 */
const StatusSchema = Schema.Literal(
  'draft',
  'proposed',
  'active',
  'rejected',
  'inactive',
  'entered-in-error'
)

const referenceArray = Schema.optionalWith(
  mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
  { default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [] }
)

const ConsentStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Consent') }),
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
      scope: Schema.suspend(() => CodeableConcept.Schema),
      category: mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
      patient: OrNullAsOptional(Schema.suspend(() => IdentifierAndReference.ReferenceSchema)),
      dateTime: OrNullAsOptional(Schema.DateTimeUtc),
      performer: referenceArray,
      organization: referenceArray,
      ...choiceElementSetPassthroughFields(
        'source',
        ChoiceElementSet.FhirR4SetChoices['Consent.source[x]']
      ),
      policy: Schema.optionalWith(mutableEncoded(Schema.Array(ConsentPolicy.Schema)), {
        default: (): readonly (typeof ConsentPolicy.Schema.Type)[] => [],
      }),
      policyRule: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      verification: Schema.optionalWith(mutableEncoded(Schema.Array(ConsentVerification.Schema)), {
        default: (): readonly (typeof ConsentVerification.Schema.Type)[] => [],
      }),
      provision: OrNullAsOptional(ConsentProvision.Schema),
    })
  )
)
  .pipe(
    filterForExclusiveChoiceElementSet(
      'source',
      ChoiceElementSet.FhirR4SetChoices['Consent.source[x]']
    )
  )
  .annotations({ jsonSchema: consentJsonSchema })

/**
 * Wire schema for a FHIR R4 `Consent` — a person's choice to permit or deny
 * actions on their data, under a policy, for given recipients, purposes and
 * periods. (The FHIR resource, not the authorization server's consent screen.)
 *
 * @remarks
 * `source[x]` allows at most one populated slot. `policy`, `verification`
 * and `provision` are typed through {@link ConsentPolicy.Schema},
 * {@link ConsentVerification.Schema} and {@link ConsentProvision.Schema},
 * the last recursively. The invariants `ppc-1` to `ppc-5` are not enforced —
 * see "Consent choice / required / backbone modeling" in
 * `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const ConsentSchema: Schema.Schema<typeof ConsentStruct.Type, FhirR4.Consent, never> = ConsentStruct

/** A decoded `Consent` — the type {@link ConsentSchema} produces. */
type Type = typeof ConsentSchema.Type

export { ConsentSchema as Schema, StatusSchema }
export type { Type }
