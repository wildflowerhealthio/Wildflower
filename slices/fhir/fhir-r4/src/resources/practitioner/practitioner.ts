import { Match, Option, Schema } from 'effect'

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
  CodeableConcept,
  ContactPoint,
  DomainResource,
  HumanName,
  HumanNameAgreement,
  IdentifierAndReference,
} from '../../data-types/index.ts'
import * as PractitionerQualification from './practitioner-qualification.ts'

const practitionerJsonSchema = {
  type: 'object',
  title: 'Practitioner',
  description: 'A person who is directly or indirectly involved in the provisioning of healthcare.',
  required: ['resourceType'],
  properties: {
    resourceType: { type: 'string', enum: ['Practitioner'] },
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
      description: 'An identifier that applies to this person in this role.',
    },
    active: {
      type: 'boolean',
      description: "Whether this practitioner's record is in active use.",
    },
    name: {
      type: 'array',
      items: { type: 'object' },
      description: 'The name(s) associated with the practitioner.',
    },
    telecom: {
      type: 'array',
      items: { type: 'object' },
      description:
        'A contact detail for the practitioner, e.g. a telephone number or an email address.',
    },
    address: {
      type: 'array',
      items: { type: 'object' },
      description:
        'Address(es) of the practitioner that are not role specific (typically home address).',
    },
    gender: {
      type: 'string',
      enum: ['male', 'female', 'other', 'unknown'],
      description:
        'Administrative Gender — the gender that the person is considered to have for administration and record keeping purposes.',
    },
    birthDate: {
      type: 'string',
      format: 'date',
      description: 'The date of birth for the practitioner.',
    },
    photo: {
      type: 'array',
      items: { type: 'object' },
      description: 'Image of the person.',
    },
    qualification: {
      type: 'array',
      items: { type: 'object' },
      description:
        'The official certifications, training, and licenses that authorize or otherwise pertain to the provision of care by the practitioner.',
    },
    communication: {
      type: 'array',
      items: { type: 'object' },
      description: 'A language the practitioner can use in patient communication.',
    },
  },
} as const

const PractitionerStruct = Schema.extend(
  Schema.Struct({ resourceType: Schema.Literal('Practitioner') }),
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
      name: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => HumanName.Schema))),
        { default: (): readonly (typeof HumanName.Schema.Type)[] => [] }
      ),
      telecom: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => ContactPoint.Schema))),
        { default: (): readonly (typeof ContactPoint.Schema.Type)[] => [] }
      ),
      address: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Address.Schema))),
        { default: (): readonly (typeof Address.Schema.Type)[] => [] }
      ),
      gender: OrNullAsOptional(AdministrativeGender),
      birthDate: OrNullAsOptional(TimelessDateFromString),
      photo: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => Attachment.Schema))),
        { default: (): readonly (typeof Attachment.Schema.Type)[] => [] }
      ),
      qualification: Schema.optionalWith(
        mutableEncoded(Schema.Array(PractitionerQualification.Schema)),
        { default: (): readonly (typeof PractitionerQualification.Schema.Type)[] => [] }
      ),
      communication: Schema.optionalWith(
        mutableEncoded(Schema.Array(Schema.suspend(() => CodeableConcept.Schema))),
        { default: (): readonly (typeof CodeableConcept.Schema.Type)[] => [] }
      ),
    })
  )
).annotations({ jsonSchema: practitionerJsonSchema })

const PractitionerSchema: Schema.Schema<
  typeof PractitionerStruct.Type,
  FhirR4.Practitioner,
  never
> = PractitionerStruct

/** A decoded `Practitioner` — the type {@link PractitionerSchema} produces. */
type Type = typeof PractitionerSchema.Type

/**
 * The identifier for a provider a source knows only by its printed `name`:
 * the name, trimmed and with each run of whitespace inside it collapsed to one
 * space, under `system`, the source's name system for its providers; `None`
 * for a blank name, which identifies nobody.
 *
 * @param system - The source's practitioner-name system, an absolute URI
 *   (`<source system>/practitioner-name`): its last path segment is what
 *   tells a name apart from an id ({@link isNameIdentifier})
 *
 * @remarks
 * A source with no id for a provider, only a name on a label or a report,
 * names them by that name, so a reference to them carries an identity
 * (`system` and `value`) and not just a `display`. The system is the
 * source's own: the same name from two sources is two providers until they
 * are merged.
 */
const nameIdentifier = (
  system: string,
  name: string
): Option.Option<IdentifierAndReference.IdentifierType> => {
  const value = name.trim().replaceAll(/\s+/g, ' ')
  return value.length === 0
    ? Option.none()
    : Option.some(IdentifierAndReference.makeIdentifier(new URL(system), value))
}

/** The last path segment of every practitioner-name system ({@link nameIdentifier}). */
const NAME_SYSTEM_SEGMENT = '/practitioner-name'

/**
 * Whether `identifier` is a provider's printed name ({@link nameIdentifier}),
 * by its system's last path segment, and not an id a source keeps a
 * provider under: a name says who a provider may be, and two records of one
 * name can be two people.
 */
const isNameIdentifier = ({ system }: IdentifierAndReference.QualifiedIdentifierType): boolean =>
  system.pathname.endsWith(NAME_SYSTEM_SEGMENT)

/**
 * The logical reference to a provider a source knows only by its printed
 * `name`: `type` `Practitioner`, {@link nameIdentifier} under `system` as the
 * `identifier`, and that identifier's value, the name trimmed with its
 * whitespace collapsed, for `display`; `None` for a blank name.
 *
 * @param system - The source's practitioner-name system
 *
 * @remarks
 * A reference that names its target by identifier alone must say what type
 * it names, or an importer reading it cannot tell a provider's name from a
 * patient's account number. With a `display` beside the identifier, the
 * importer's Place step adds an implied record for the Practitioner it names when
 * no record of the import holds one, named by the `display`; one name spelt two
 * ways is one key, so it shows as one name too.
 */
const tryReferenceFromName = (
  system: string,
  name: string
): Option.Option<IdentifierAndReference.ReferenceType> =>
  Option.map(nameIdentifier(system, name), (identifier) => ({
    ...IdentifierAndReference.emptyReference,
    type: 'Practitioner',
    identifier,
    display: identifier.value,
  }))

const encodeReference = Schema.encodeSync(IdentifierAndReference.ReferenceSchema)

/**
 * {@link tryReferenceFromName} as wire, for a source that builds its resources
 * as JSON before decoding them (the Shoppers kinds, the DICOM study).
 */
const tryReferenceWireFromName = (system: string, name: string): Option.Option<FhirR4.Reference> =>
  Option.map(tryReferenceFromName(system, name), encodeReference)

/** A `Practitioner` on, or bound for, the server: one with an `id`. */
type WithId = Type & { readonly id: string }

/**
 * What a practitioner's name agrees with a stored one on: `FamilyAndGiven`
 * when the family names are equal and the stored name has every given name
 * the query's has (at least one); else `FamilyOnly` when the family names
 * are equal, or a word of one is a word of the other's
 * (`HumanName.anyFamilyWordShared`): "Dr. Smith" and "John Smith", "Anna
 * Lee" and "Ben Lee", "M.H. CHAN" and "CHAN"; `None` when they agree on
 * nothing.
 *
 * @remarks
 * For a provider a shared last name is worth offering, whatever the given
 * names say. A source can print a doctor's initials, or a second family
 * name, in the family name; it is compared as the source gives it, a word
 * at a time, and not read apart.
 */
const agreementOfNames: HumanNameAgreement.AgreementOfNames = (queryName, storedName) =>
  Match.value({
    familyNamesEqual: queryName.family === storedName.family,
    givenNamesCovered: HumanName.givenNamesCovered(queryName, storedName),
    anyFamilyWordShared: HumanName.anyFamilyWordShared(queryName, storedName),
  }).pipe(
    Match.when({ familyNamesEqual: true, givenNamesCovered: true }, () =>
      Option.some(HumanNameAgreement.FamilyAndGiven())
    ),
    Match.when({ familyNamesEqual: true }, () => Option.some(HumanNameAgreement.FamilyOnly())),
    Match.when({ anyFamilyWordShared: true }, () => Option.some(HumanNameAgreement.FamilyOnly())),
    Match.orElse(() => Option.none())
  )

/**
 * What the names of the stored Practitioner `stored` agree with `query`'s
 * on ({@link agreementOfNames}); `None` when they agree on nothing. Any
 * name of the query is compared with any name of the stored Practitioner,
 * the most agreement winning (`HumanNameAgreement.mostBetween`).
 */
const nameAgreementBetween = (query: Type, stored: Type): Option.Option<HumanNameAgreement.Type> =>
  HumanNameAgreement.mostBetween(query.name, stored.name, agreementOfNames)

export {
  isNameIdentifier,
  nameAgreementBetween,
  nameIdentifier,
  PractitionerSchema as Schema,
  tryReferenceFromName,
  tryReferenceWireFromName,
}
export type { Type, WithId }
