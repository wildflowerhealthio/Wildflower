import { DateTime, Effect, Match, Option, Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  TimelessDateFromString,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import {
  Address,
  AdministrativeGender,
  Attachment,
  ChoiceElementSet,
  CodeableConcept,
  filterForExclusiveChoiceElementSet,
  choiceElementSetPassthroughFields,
  ContactPoint,
  DomainResource,
  HumanName,
  HumanNameAgreement,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import * as PatientCommunication from './patient-communication.ts'
import * as PatientContact from './patient-contact.ts'
import * as PatientLink from './patient-link.ts'

const patientJsonSchema = {
  type: 'object',
  title: 'Patient',
  description:
    'Demographics and other administrative information about an individual or animal receiving care or other health-related services.',
  required: ['resourceType'],
  properties: {
    resourceType: { type: 'string', enum: ['Patient'] },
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
    active: {
      type: 'boolean',
      description: 'Whether this patient record is in active use.',
    },
    address: {
      type: 'array',
      items: { type: 'object' },
      description:
        'An address for the individual. Patient may have multiple addresses with different uses or applicable periods.',
    },
    birthDate: {
      type: 'string',
      format: 'date',
      description: 'The date of birth for the individual.',
    },
    communication: {
      type: 'array',
      items: { type: 'object' },
      description:
        'A language which may be used to communicate with the patient about his or her health.',
    },
    contact: {
      type: 'array',
      items: { type: 'object' },
      description: 'A contact party (e.g. guardian, partner, friend) for the patient.',
    },
    deceasedBoolean: {
      type: 'boolean',
      description: 'Indicates if the individual is deceased or not.',
    },
    deceasedDateTime: {
      type: 'string',
      format: 'date-time',
      description: 'Indicates if the individual is deceased or not.',
    },
    gender: {
      type: 'string',
      enum: ['male', 'female', 'other', 'unknown'],
      description: 'Administrative gender - the gender that the patient is considered to have.',
    },
    generalPractitioner: {
      type: 'array',
      items: { type: 'object' },
      description:
        "Patient's nominated care provider. May be a primary care provider, a patient nominated care manager, or organization.",
    },
    identifier: {
      type: 'array',
      items: { type: 'object' },
      description: 'An identifier for this patient.',
    },
    link: {
      type: 'array',
      items: { type: 'object' },
      description: 'Link to another patient resource that concerns the same actual patient.',
    },
    managingOrganization: {
      type: 'object',
      description:
        'Organization that is the custodian of the patient record. There is only one managing organization for a specific patient record.',
    },
    maritalStatus: {
      type: 'object',
      description: "This field contains a patient's most recent marital (civil) status.",
    },
    multipleBirthBoolean: {
      type: 'boolean',
      description: 'Indicates whether the patient is part of a multiple (boolean) birth.',
    },
    multipleBirthInteger: {
      type: 'integer',
      description: 'Indicates the actual birth order when the patient is part of a multiple birth.',
    },
    name: {
      type: 'array',
      items: { type: 'object' },
      description:
        'A name associated with the individual. A patient may have multiple names with different uses or applicable periods.',
    },
    photo: {
      type: 'array',
      items: { type: 'object' },
      description: 'Image of the patient.',
    },
    telecom: {
      type: 'array',
      items: { type: 'object' },
      description:
        'A contact detail (e.g. a telephone number or an email address) by which the individual may be contacted.',
    },
  },
} as const

const PatientStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Patient') }),
  mutableEncoded(
    StructNoContext({
      ...DomainResource.fields,
      active: OrNullAsOptional(Schema.Boolean),
      address: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Address.Schema))),
        { default: (): readonly (typeof Address.Schema.Type)[] => [] }
      ),
      birthDate: OrNullAsOptional(TimelessDateFromString),
      communication: Schema.optionalWith(
        mutableEncoded(Schema.Array(PatientCommunication.Schema)),
        { default: (): readonly (typeof PatientCommunication.Schema.Type)[] => [] }
      ),
      contact: Schema.optionalWith(mutableEncoded(Schema.Array(PatientContact.Schema)), {
        default: (): readonly (typeof PatientContact.Schema.Type)[] => [],
      }),
      ...choiceElementSetPassthroughFields(
        'deceased',
        ChoiceElementSet.FhirR4SetChoices['Patient.deceased[x]']
      ),
      gender: OrNullAsOptional(AdministrativeGender),
      generalPractitioner: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.ReferenceSchema))),
        {
          default: (): readonly (typeof IdentifierAndReference.ReferenceSchema.Type)[] => [],
        }
      ),
      identifier: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => IdentifierAndReference.IdentifierSchema))),
        {
          default: (): readonly (typeof IdentifierAndReference.IdentifierSchema.Type)[] => [],
        }
      ),
      link: Schema.optionalWith(mutableEncoded(Schema.Array(PatientLink.Schema)), {
        default: (): readonly (typeof PatientLink.Schema.Type)[] => [],
      }),
      managingOrganization: OrNullAsOptional(
        Schema.suspend(() => IdentifierAndReference.ReferenceSchema)
      ),
      maritalStatus: OrNullAsOptional(Schema.suspend(() => CodeableConcept.Schema)),
      ...choiceElementSetPassthroughFields(
        'multipleBirth',
        ChoiceElementSet.FhirR4SetChoices['Patient.multipleBirth[x]']
      ),
      name: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => HumanName.Schema))),
        { default: (): readonly (typeof HumanName.Schema.Type)[] => [] }
      ),
      photo: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Attachment.Schema))),
        { default: (): readonly (typeof Attachment.Schema.Type)[] => [] }
      ),
      telecom: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => ContactPoint.Schema))),
        { default: (): readonly (typeof ContactPoint.Schema.Type)[] => [] }
      ),
    })
  )
)
  .pipe(
    filterForExclusiveChoiceElementSet(
      'deceased',
      ChoiceElementSet.FhirR4SetChoices['Patient.deceased[x]']
    ),
    filterForExclusiveChoiceElementSet(
      'multipleBirth',
      ChoiceElementSet.FhirR4SetChoices['Patient.multipleBirth[x]']
    )
  )
  .annotations({ jsonSchema: patientJsonSchema })

const PatientSchema: Schema.Schema<typeof PatientStruct.Type, FhirR4.Patient, never> = PatientStruct

/** A decoded `Patient` — the type {@link PatientSchema} produces. */
type Type = typeof PatientSchema.Type

/**
 * A name part in Unicode NFC, lower-cased, trimmed, and with every run of
 * whitespace collapsed to one space, so an accented letter spelled as one code
 * point or as a letter plus a combining mark reads as the same part.
 */
const normalizeNamePart = (namePart: string): string =>
  namePart.normalize('NFC').trim().replaceAll(/\s+/g, ' ').toLowerCase()

/**
 * A patient's demographics as one person is told from another: the family
 * and given names of the name they go by (`HumanName.currentName`, among the
 * names that state a family or a given name: a `text`-only name shows but
 * tells no one apart), each normalised as {@link normalizeNamePart} does, and
 * the birth date; each `None` when the patient does not state it.
 */
interface Demographics {
  readonly family: Option.Option<string>
  /** The given names joined by a space. */
  readonly given: Option.Option<string>
  readonly birthDate: Option.Option<typeof TimelessDateFromString.Type>
}

/** Whether `name` states a family or a given name, the parts demographics are read from. */
const hasNameParts = (name: typeof HumanName.Schema.Type): boolean =>
  name.family !== null || name.given.length > 0

/**
 * The {@link Demographics} of `patient`: what a review compares two records
 * of one person by. Which name is current is judged at the clock's now, so
 * an Effect.
 */
const demographics = (patient: Type): Effect.Effect<Demographics> =>
  Effect.map(DateTime.now, (now) => {
    const currentName = HumanName.currentName(patient.name.filter(hasNameParts), now)
    return {
      family: currentName.pipe(
        Option.flatMapNullable((name) => name.family),
        Option.map(normalizeNamePart),
        Option.filter((namePart) => namePart.length > 0)
      ),
      given: currentName.pipe(
        Option.map((name) => normalizeNamePart(name.given.join(' '))),
        Option.filter((namePart) => namePart.length > 0)
      ),
      birthDate: Option.fromNullable(patient.birthDate),
    }
  })

/**
 * SKETCH (#1567). The day `patient` was born, when their birth date names a
 * whole one; `None` when it is missing or partial. The one reading of a
 * birth date that matching uses: {@link areBornOnDifferentDays} and
 * {@link areBornOnSameDay} read both dates through it, so both are false
 * when either is `None`.
 *
 * @remarks
 * Today every birth date that decodes names a whole day, so this is the
 * birth date when there is one. With #2072, which decodes `1980` and
 * `1980-05` too, it is the birth date when `FhirDate.precisionOf` it is
 * `day`.
 */
declare const wholeBirthDateOf: (patient: Type) => Option.Option<NonNullable<Type['birthDate']>>

/**
 * Whether `first` and `second` are born on different days: both state a
 * birth date, and the two differ. One that states none is born on no day
 * known to differ.
 */
const areBornOnDifferentDays = (first: Type, second: Type): boolean =>
  first.birthDate !== null && second.birthDate !== null && first.birthDate !== second.birthDate

/** Whether `first` and `second` are born on the same day: both state a birth date, and the two are equal. */
const areBornOnSameDay = (first: Type, second: Type): boolean =>
  first.birthDate !== null && first.birthDate === second.birthDate

/**
 * What a patient's name agrees with a stored one on: `FamilyAndGiven` when
 * the family names are equal and the stored name has every given name the
 * query's has (at least one); `FamilyOnly` when the family names are equal
 * and the given names are not so covered; `GivenOnly` when the family names
 * differ and any given name is shared; `None` when they agree on nothing.
 */
const agreementOfNames: HumanNameAgreement.AgreementOfNames = (queryName, storedName) =>
  Match.value({
    familyNamesEqual: queryName.family === storedName.family,
    givenNamesCovered: HumanName.givenNamesCovered(queryName, storedName),
    anyGivenNameShared: HumanName.anyGivenNameShared(queryName, storedName),
  }).pipe(
    Match.when({ familyNamesEqual: true, givenNamesCovered: true }, () =>
      Option.some(HumanNameAgreement.FamilyAndGiven())
    ),
    Match.when({ familyNamesEqual: true }, () => Option.some(HumanNameAgreement.FamilyOnly())),
    Match.when({ anyGivenNameShared: true }, () => Option.some(HumanNameAgreement.GivenOnly())),
    Match.orElse(() => Option.none())
  )

/**
 * What the names of the Patient `stored` agree with `query`'s on
 * ({@link agreementOfNames}); `None` when they agree on nothing. Any name
 * of the query is compared with any name of the stored Patient, the most
 * agreement winning (`HumanNameAgreement.mostBetween`). Nothing but the
 * names is read: when two Patients' names are worth comparing is a
 * caller's to say.
 */
const nameAgreementBetween = (query: Type, stored: Type): Option.Option<HumanNameAgreement.Type> =>
  HumanNameAgreement.mostBetween(query.name, stored.name, agreementOfNames)

export {
  areBornOnDifferentDays,
  areBornOnSameDay,
  demographics,
  nameAgreementBetween,
  PatientSchema as Schema,
  wholeBirthDateOf,
}
export type { Demographics, Type }
