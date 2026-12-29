import { DecodeDiagnosticQuestion, unreadFieldsOf } from '@wildflowerhealthio/decode-diagnostics'
import { type WithoutId, withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import { Patient, type FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  HttpResponseKind,
  JsonFromResponse,
  recognizePortal,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import {
  Array as Arr,
  Effect,
  identity,
  type ParseResult,
  RegExp as EffectRegExp,
  Schema,
} from 'effect'

import { answerableFromPayload, type BodyQuestion, fieldsNotRead } from '../body-questions.ts'
import {
  DecodableEntries,
  type DecodedEntries,
  MalformedAsAbsent,
  noEntries,
} from '../lenient-schemas.ts'
import { portalGetMatcher, SHOPPERS_API_BASE_URL } from '../portal-url.ts'
import { ShoppersIdentifierSystem } from '../shoppers.ts'

/**
 * A postal address as the customers payload carries it: every part optional,
 * and one that is `null` or malformed reads as absent ({@link MalformedAsAbsent}).
 */
const SourceAddress = Schema.Struct({
  line1: MalformedAsAbsent(Schema.String),
  line2: MalformedAsAbsent(Schema.String),
  city: MalformedAsAbsent(Schema.String),
  province: MalformedAsAbsent(Schema.String),
  postalCode: MalformedAsAbsent(Schema.String),
})

type SourceAddress = typeof SourceAddress.Type

/**
 * One managed person under an account (`patients[]`). `id` is required
 * — the key of the demographic Patient this becomes, and the id `subject`
 * references resolve to. Every other field is optional, and one that is `null`
 * or malformed (a `phoneNumber` sent as a number, say) reads as absent
 * ({@link MalformedAsAbsent}), so a person with an `id` is always kept.
 */
const SourcePatient = Schema.Struct({
  id: Schema.String,
  firstName: MalformedAsAbsent(Schema.String),
  lastName: MalformedAsAbsent(Schema.String),
  displayName: MalformedAsAbsent(Schema.String),
  phoneNumber: MalformedAsAbsent(Schema.String),
  address: MalformedAsAbsent(SourceAddress),
})

type SourcePatient = typeof SourcePatient.Type

/** The account's contact email and phone, each absent when `null` or malformed. */
const SourceAccountContact = Schema.Struct({
  email: MalformedAsAbsent(Schema.String),
  phoneNumber: MalformedAsAbsent(Schema.String),
})

/** The customers payload, its `patients` each read by `person`. */
// Its return type is the two shapes it spells, so it is inferred.
// oxlint-disable-next-line typescript/explicit-function-return-type
const customerPayloadOf = <A, I>(person: Schema.Schema<A, I>) =>
  Schema.Union(
    Schema.Struct({
      customer: Schema.Struct({
        ...SourceAccountContact.fields,
        patients: Schema.optionalWith(DecodableEntries(person), { nullable: true }),
      }),
    }),
    Schema.Struct({
      accountInfo: MalformedAsAbsent(SourceAccountContact),
      patients: Schema.NullOr(DecodableEntries(person)),
    })
  )

/**
 * Just-enough schema for one bespoke (non-FHIR) customers payload: the people
 * the account manages, and the account's contact email and phone.
 *
 * @remarks
 * The portal has sent two shapes: the account and its `patients` under
 * `customer`, and `patients` at the top level beside `accountInfo`. The
 * second is known from a real capture's field names alone, so that
 * `accountInfo` holds the email and phone is a guess, and one that costs
 * nothing: a field it does not have reads as absent. It must have a
 * `patients`, so an error body is neither shape.
 *
 * The account's other fields are not read: an account is not a person, and
 * every person it manages, the holder included, is one of `patients`.
 * `patients` decodes entry by entry ({@link DecodableEntries}): an entry that
 * is not a {@link SourcePatient} (no `id`, an `id` that is not a string, or
 * not an object at all) is counted, not decoded, and never fails the payload.
 */
const CustomerPayload = customerPayloadOf(SourcePatient)

type CustomerPayload = typeof CustomerPayload.Type

/** What the source reads of an account: how to reach it, and the people it manages. */
interface Account {
  readonly contact: SourceContact
  readonly people: DecodedEntries<SourcePatient>
}

/** The {@link Account} of either shape of the payload. */
const accountOf = (payload: CustomerPayload): Account =>
  'customer' in payload
    ? { contact: payload.customer, people: payload.customer.patients ?? noEntries }
    : { contact: payload.accountInfo ?? {}, people: payload.patients ?? noEntries }

const decodeCustomer = Schema.decode(Schema.parseJson(CustomerPayload))
const decodePatient = Schema.decodeUnknown(withForbiddenId(Patient.Schema))

/**
 * The R4 `HumanName[]` wire for a person's family/given pair (or a `text`-only
 * name from their combined display name); `undefined` when the source names
 * nothing.
 */
const nameWire = ({
  firstName,
  lastName,
  displayName,
}: SourcePatient): ReadonlyArray<Record<string, unknown>> | undefined => {
  if (firstName != null || lastName != null) {
    return [
      {
        ...(lastName != null ? { family: lastName } : {}),
        ...(firstName != null ? { given: [firstName] } : {}),
        ...(displayName != null ? { text: displayName } : {}),
      },
    ]
  }
  if (displayName != null) return [{ text: displayName }]
  return undefined
}

/**
 * The R4 `Address[]` wire for a source address, emitting only the parts present;
 * `undefined` when there are none.
 */
const addressWire = (
  address: SourceAddress | undefined
): ReadonlyArray<Record<string, unknown>> | undefined => {
  if (address == null) return undefined
  const line = [address.line1, address.line2].filter((l): l is string => l != null && l.length > 0)
  const wire: Record<string, unknown> = {}
  if (line.length > 0) wire['line'] = line
  if (address.city != null) wire['city'] = address.city
  if (address.province != null) wire['state'] = address.province
  if (address.postalCode != null) wire['postalCode'] = address.postalCode
  return Object.keys(wire).length > 0 ? [wire] : undefined
}

/** Contact details as the customers payload carries them, a person's or the account's. */
interface SourceContact {
  readonly email?: string | undefined
  readonly phoneNumber?: string | undefined
}

/**
 * The `telecom` wire for `contacts`, in order, each `system` + `value` once;
 * `undefined` when there are none.
 */
const telecomWire = (
  contacts: readonly SourceContact[]
): ReadonlyArray<Record<string, unknown>> | undefined => {
  const telecom = Arr.dedupeWith(
    contacts.flatMap(({ email, phoneNumber }) => [
      ...(email == null ? [] : [{ system: 'email', value: email }]),
      ...(phoneNumber == null ? [] : [{ system: 'phone', value: phoneNumber }]),
    ]),
    (left, right) => left.system === right.system && left.value === right.value
  )
  return telecom.length > 0 ? telecom : undefined
}

/**
 * The detached demographic `Patient` **wire** for one managed person, keyed
 * by the person's `patientId` in `ShoppersIdentifierSystem.PatientId` (the
 * key `subject` references name), and reached at their own phone and then at
 * each of `alsoReachedAt`.
 */
const patientWire = (
  patient: SourcePatient,
  alsoReachedAt: readonly SourceContact[]
): Record<string, unknown> => {
  const wire: Record<string, unknown> = {
    resourceType: 'Patient',
    identifier: [
      {
        system: ShoppersIdentifierSystem.PatientId,
        value: patient.id,
      },
    ],
  }
  const name = nameWire(patient)
  if (name != null) wire['name'] = name
  const telecom = telecomWire([{ phoneNumber: patient.phoneNumber }, ...alsoReachedAt])
  if (telecom != null) wire['telecom'] = telecom
  const address = addressWire(patient.address)
  if (address != null) wire['address'] = address
  return wire
}

/** The demographic `Patient` for one managed person, also reached at each of `alsoReachedAt`. */
const demographicPatientOf = (
  patient: SourcePatient,
  alsoReachedAt: readonly SourceContact[]
): Effect.Effect<WithoutId<typeof Patient.Schema.Type>, ParseResult.ParseError> =>
  decodePatient(patientWire(patient, alsoReachedAt))

/**
 * Whether an account manages exactly one person: its `patients` list holds
 * one entry, and that entry decoded. Only then are the account's email and
 * phone surely that person's.
 */
const managesOnePerson = ({ decoded, undecodable }: DecodedEntries<SourcePatient>): boolean =>
  decoded.length === 1 && undecodable === 0

/**
 * {@link CustomerPayload} with no person refused for want of an `id`, so the
 * fields-not-read question names the fields of one the decode drops.
 */
const LooseCustomerPayload = customerPayloadOf(
  Schema.Struct({ ...SourcePatient.fields, id: Schema.optional(Schema.Unknown) })
)

/** The customers kind's questions about each body it claims. */
const customerBodyQuestions: readonly BodyQuestion[] = [
  // The account's email and phone join the one person's `telecom`.
  answerableFromPayload(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/accounts-managing-one-person',
      asks: 'Does each account manage exactly one person?',
      tells:
        'How often the account’s email and phone are written on the one person it manages, who may be the account holder’s child.',
    }),
    CustomerPayload,
    (payload) =>
      DecodeDiagnosticQuestion.countYesOrNo([accountOf(payload).people], managesOnePerson)
  ),
  // `DecodableEntries` drops a person with no string `id`; only a log line counts them.
  answerableFromPayload(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/people-decode',
      asks: 'Does each person an account manages decode and have an id?',
      tells:
        'The rest are dropped, and their prescriptions name a patient no record stands for. The fields not read name what such a person has in place of an `id`.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'Someone this pharmacy account manages could not be read, so their prescriptions may not name them.',
      },
    }),
    CustomerPayload,
    (payload) => {
      const { decoded, undecodable } = accountOf(payload).people
      return DecodeDiagnosticQuestion.countYesOrNo(
        [...decoded.map(() => true), ...Array.from({ length: undecodable }, () => false)],
        identity
      )
    }
  ),
  answerableFromPayload(fieldsNotRead, LooseCustomerPayload, (_payload, json) =>
    unreadFieldsOf(LooseCustomerPayload, json, ['customers'])
  ),
]

/**
 * The exact customers XHR URL (`customerUrlOf`), anchored and pinned to
 * {@link SHOPPERS_API_BASE_URL} + full path with an optional query;
 * `[^/?#]+(?:\?|$)` keeps the uuid a single segment (so `…/pcid/<uuid>/toasts`
 * is rejected). Disjoint from the sibling kinds.
 */
const customerUrl = new RegExp(
  `^${EffectRegExp.escape(SHOPPERS_API_BASE_URL)}/customers/pcid/[^/?#]+(?:\\?|$)`
)

/**
 * Entity for the Shoppers customers XHR: one bespoke JSON object carrying the
 * account and the people it manages, synthesized into a demographic `Patient`
 * per `patients[]` entry and nothing else: the account is not a
 * person, so it is no Patient. When `patients` lists exactly one entry, and it
 * is a person, the account's email and phone are theirs too and join their
 * `telecom`; with any other entry beside them, nothing says whose they are, so
 * they are dropped. This entity — not {@link PrescriptionResponseKind} — owns
 * the subject Patient records, so a run where this XHR fails leaves those
 * `subject` references dangling (tolerated; not FK-enforced). A patient entry that does not decode as a
 * {@link SourcePatient} (one with no string `id`, or not an object)
 * drops-and-counts via `Effect.logInfo`; a malformed optional field only drops
 * that field.
 */
const CustomerResponseKind: HttpResponseKind.HttpResponseKind<FhirResourceWithoutId> =
  HttpResponseKind.make({
    name: 'CustomerResponseKind',
    tryRecognize: recognizePortal(portalGetMatcher(customerUrl)),
    bodyQuestions: customerBodyQuestions,
    parse: (response) =>
      Effect.gen(function* () {
        const { contact, people } = accountOf(
          yield* decodeCustomer(JsonFromResponse.asText(response))
        )
        const { decoded: sourcePatients, undecodable } = people
        const accountContacts: readonly SourceContact[] = managesOnePerson(people) ? [contact] : []
        const patients = yield* Effect.forEach(sourcePatients, (patient) =>
          demographicPatientOf(patient, accountContacts)
        )
        if (undecodable > 0) {
          yield* Effect.logInfo(
            `CustomerResponseKind: dropped ${undecodable} of ${undecodable + sourcePatients.length} patient entries that do not decode (no string id, or not an object)`
          )
        }
        return patients
      }),
  })

export { CustomerResponseKind, CustomerPayload, SourcePatient }
