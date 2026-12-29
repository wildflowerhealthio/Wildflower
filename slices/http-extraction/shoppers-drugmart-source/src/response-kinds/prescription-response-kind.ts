import {
  CopiedName,
  DecodeDiagnosticQuestion,
  unreadFieldsOf,
} from '@wildflowerhealthio/decode-diagnostics'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { FhirString, withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  MedicationDispense,
  MedicationRequest,
  Practitioner,
  type FhirResourceWithoutId,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  HttpResponseKind,
  JsonFromResponse,
  recognizePortal,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import {
  Array as Arr,
  Effect,
  Match,
  Option,
  pipe,
  Predicate,
  RegExp as EffectRegExp,
  Schema,
} from 'effect'

import {
  answerableFromPayload,
  type BodyQuestion,
  fieldsNotRead,
  fillEntriesAnswerOf,
  fillEntriesDecode,
  howDatesAreWritten,
} from '../body-questions.ts'
import {
  dateSpellingOf,
  statedDatesOf,
  decodesAsDateTime,
  firstDateTime,
  startOfDateTime,
  wholeDaysBetween,
} from '../dates.ts'
import { DecodableEntries, noEntries } from '../lenient-schemas.ts'
import { portalGetMatcher, SHOPPERS_API_BASE_URL } from '../portal-url.ts'
import {
  PRESCRIPTION_STATUS_TYPE_SYSTEM,
  PRESCRIPTION_STATUS_TYPES,
  prescriptionNumberIdentifier,
  ShoppersIdentifierSystem,
  shoppersStoreDisplay,
  shoppersStoreLocatorUrl,
} from '../shoppers.ts'
import { medicationWire } from './medication-wire.ts'

/** True for a value that is itself a dispense object (carries a `dispenseId`). */
const isDispenseLike = (value: unknown): boolean =>
  value !== null && typeof value === 'object' && 'dispenseId' in value

/**
 * Unwrap a numeric-keyed dispense wrapper (`[{ "0": { dispenseId, … } }]` →
 * `[{ dispenseId, … }]`); an entry that already looks like a dispense, or any
 * other, passes through untouched. The `every(isDispenseLike)` guard is
 * load-bearing: without it a genuine `dispenseId`-less dispense is mistaken for
 * a wrapper and shredded into its scalar values. Never observed in a real
 * capture (flat arrays there) — retained as belt-and-braces.
 */
const flattenDispenses = (raw: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  raw.flatMap((entry) => {
    if (entry !== null && typeof entry === 'object' && !('dispenseId' in entry)) {
      const values = Object.values(entry)
      if (values.length > 0 && values.every(isDispenseLike)) return values
    }
    return [entry]
  })

/**
 * One dispense record inside a prescription's `dispenses` array; every field
 * optional, and `null` reads as absent.
 */
const SourceDispense = Schema.Struct({
  dispenseId: Schema.optionalWith(Schema.String, { nullable: true }),
  quantityDispensed: Schema.optionalWith(Schema.Number, { nullable: true }),
  status: Schema.optionalWith(Schema.String, { nullable: true }),
  dispenseDate: Schema.optionalWith(Schema.String, { nullable: true }),
})

type SourceDispense = typeof SourceDispense.Type

/**
 * Just-enough schema for one bespoke (non-FHIR) prescription-status payload. Only
 * `id` (→ `MedicationRequest.id`) and `patientId` (→ the `subject`) are required;
 * the rest is optional and lenient, and reads `null` as absent. `dispenses` is a
 * flat array decoded entry by entry ({@link DecodableEntries}): an entry that is
 * not a {@link SourceDispense} is counted, not decoded, and never fails the
 * payload. The status flags drive `MedicationRequest.status`.
 */
const SourcePrescription = Schema.Struct({
  id: Schema.String,
  patientId: Schema.String,
  prescriptionNumber: Schema.optionalWith(Schema.Number, { nullable: true }),
  brandName: Schema.optionalWith(Schema.String, { nullable: true }),
  chemicalName: Schema.optionalWith(Schema.String, { nullable: true }),
  numFillsLeft: Schema.optionalWith(Schema.Number, { nullable: true }),
  prescriberName: Schema.optionalWith(Schema.String, { nullable: true }),
  status: Schema.optionalWith(
    Schema.Struct({
      label: Schema.optionalWith(Schema.String, { nullable: true }),
      portalLabel: Schema.optionalWith(Schema.String, { nullable: true }),
      labelDescription: Schema.optionalWith(Schema.String, { nullable: true }),
      // The portal's machine-readable status enum; the set is open, so a free string.
      type: Schema.optionalWith(Schema.String, { nullable: true }),
    }),
    { nullable: true }
  ),
  din: Schema.optionalWith(Schema.String, { nullable: true }),
  direction: Schema.optionalWith(Schema.String, { nullable: true }),
  refillQuantity: Schema.optionalWith(Schema.Number, { nullable: true }),
  expiryDate: Schema.optionalWith(Schema.String, { nullable: true }),
  lastFillDate: Schema.optionalWith(Schema.String, { nullable: true }),
  // `lastFillDate` / `nextFillDate` bound the fill window and the supply one fill
  // lasts (see {@link dispenseRequestWire}).
  nextFillDate: Schema.optionalWith(Schema.String, { nullable: true }),
  // The store id → the store-locator link on `dispenseRequest.performer` (and
  // each dispense's `location`); lenient on string vs number.
  storeId: Schema.optionalWith(Schema.Union(Schema.String, Schema.Number), { nullable: true }),
  // `expired`/`archived` drive `MedicationRequest.status` (see {@link requestStatus});
  // `renewable` is decoded but not mapped.
  expired: Schema.optionalWith(Schema.Boolean, { nullable: true }),
  archived: Schema.optionalWith(Schema.Boolean, { nullable: true }),
  renewable: Schema.optionalWith(Schema.Boolean, { nullable: true }),
  // The prior rx's number → an identifier-only `priorPrescription` reference (its
  // uuid is unknown).
  previousPrescription: Schema.optionalWith(Schema.Number, { nullable: true }),
  dispenses: Schema.optionalWith(DecodableEntries(SourceDispense, flattenDispenses), {
    nullable: true,
  }),
})

type SourcePrescription = typeof SourcePrescription.Type

const decodePrescription = Schema.decode(Schema.parseJson(SourcePrescription))
const decodeRequest = Schema.decodeUnknown(withForbiddenId(MedicationRequest.Schema))
const decodeDispense = Schema.decodeUnknown(withForbiddenId(MedicationDispense.Schema))

/**
 * The status-feed fill `status` words the decode knows, upper-cased as it
 * reads them, each with the R4 `MedicationDispense.status` it maps to.
 */
const DISPENSE_STATUS_BY_WORD: ReadonlyMap<string, string> = new Map([
  ['COMPLETE', 'completed'],
  ['COMPLETED', 'completed'],
  ['IN_PROGRESS', 'in-progress'],
  ['IN-PROGRESS', 'in-progress'],
  ['CANCELLED', 'cancelled'],
  ['CANCELED', 'cancelled'],
])

/** Map the portal dispense status onto the FHIR R4 `MedicationDispense.status` value set. */
const dispenseStatus = (status: string | undefined): string =>
  DISPENSE_STATUS_BY_WORD.get((status ?? '').toUpperCase()) ?? 'unknown'

/** The logical reference wire to the managed person keyed by `patientId`. */
const patientReference = (patientId: string): Record<string, unknown> => ({
  ...LogicalReference.makeEncodedReference('Patient', {
    system: ShoppersIdentifierSystem.PatientId,
    value: patientId,
  }),
})

/** UCUM, the code system FHIR quantities use for units of measure. */
const UCUM_SYSTEM = 'http://unitsofmeasure.org'

/**
 * The whole days from `lastFillDate` to `nextFillDate`, negative when the next
 * is before the last; `None` unless both decode as `dateTime`s.
 */
const daysToNextFillOf = (rx: SourcePrescription): Option.Option<number> =>
  Option.map(
    Option.all({
      lastFill: startOfDateTime(rx.lastFillDate),
      nextFill: startOfDateTime(rx.nextFillDate),
    }),
    ({ lastFill, nextFill }) => wholeDaysBetween(lastFill, nextFill)
  )

/**
 * The days one fill's supply lasts ({@link daysToNextFillOf}); `undefined`
 * unless they come to at least one.
 */
const supplyDaysPerFillOf = (rx: SourcePrescription): number | undefined =>
  Option.getOrUndefined(Option.filter(daysToNextFillOf(rx), (supplyDays) => supplyDays > 0))

/** Build the R4 `MedicationRequest.dispenseRequest` wire, or `undefined` if it would be empty. */
const dispenseRequestWire = (rx: SourcePrescription): Record<string, unknown> | undefined => {
  const dr: Record<string, unknown> = {}
  const store = storeReferenceWire(rx)
  if (store != null) dr['performer'] = store
  if (rx.numFillsLeft != null && Number.isFinite(rx.numFillsLeft)) {
    const repeats = Math.trunc(rx.numFillsLeft)
    if (repeats >= 0) dr['numberOfRepeatsAllowed'] = repeats
  }
  if (rx.refillQuantity != null && Number.isFinite(rx.refillQuantity)) {
    dr['quantity'] = { value: rx.refillQuantity }
  }
  const supplyDaysPerFill = supplyDaysPerFillOf(rx)
  if (supplyDaysPerFill != null) {
    dr['expectedSupplyDuration'] = {
      value: supplyDaysPerFill,
      unit: 'day',
      system: UCUM_SYSTEM,
      code: 'd',
    }
  }
  // The fill window: `lastFillDate` opens it, `nextFillDate` (else `expiryDate`) closes it.
  const validityStart = firstDateTime(rx.lastFillDate)
  const validityEnd = firstDateTime(rx.nextFillDate, rx.expiryDate)
  if (validityStart != null || validityEnd != null) {
    dr['validityPeriod'] = {
      ...(validityStart != null ? { start: validityStart } : {}),
      ...(validityEnd != null ? { end: validityEnd } : {}),
    }
  }
  return Object.keys(dr).length > 0 ? dr : undefined
}

/**
 * The dispensing store as a `Reference` to its public store-locator URL, named
 * after its store number — the wire for both `dispenseRequest.performer` and
 * each dispense's `location`; `undefined` when no store id is present.
 */
const storeReferenceWire = (rx: SourcePrescription): Record<string, unknown> | undefined => {
  if (rx.storeId == null) return undefined
  const storeId = String(rx.storeId)
  if (storeId.length === 0) return undefined
  return { reference: shoppersStoreLocatorUrl(storeId), display: shoppersStoreDisplay(storeId) }
}

/**
 * Map the portal's status flags onto `MedicationRequest.status`: a prescription
 * that is `expired` or `archived` is `'stopped'`, and any other is a current
 * prescription, `'active'`. The portal's `status.type` (what the dashboard
 * offers next, such as a refill or a renewal) does not affect it.
 */
const requestStatus = (rx: SourcePrescription): string =>
  rx.expired === true || rx.archived === true ? 'stopped' : 'active'

/**
 * The `statusReason` wire: the machine `status.type` as a coding under
 * {@link PRESCRIPTION_STATUS_TYPE_SYSTEM}, plus the human label as `text`;
 * `undefined` when neither is present.
 */
const statusReasonWire = (rx: SourcePrescription): Record<string, unknown> | undefined => {
  const type = rx.status?.type
  const text = rx.status?.portalLabel ?? rx.status?.label
  if (type == null && text == null) return undefined
  return {
    ...(type != null ? { coding: [{ system: PRESCRIPTION_STATUS_TYPE_SYSTEM, code: type }] } : {}),
    ...(text != null ? { text } : {}),
  }
}

/**
 * The `requester` wire for a prescriber the portal knows only by name:
 * `fhir-r4`'s `Practitioner.tryReferenceWireFromName` in
 * `ShoppersIdentifierSystem.PractitionerName`, a logical reference that
 * states its type, names the provider by the name identifier and shows the
 * name as printed, so Place adds an implied record for the Practitioner it names.
 * `undefined` for a blank name.
 */
const requesterWireOfName = (
  prescriberName: string
): typeof IdentifierAndReference.ReferenceSchema.Encoded | undefined =>
  Option.getOrUndefined(
    Practitioner.tryReferenceWireFromName(ShoppersIdentifierSystem.PractitionerName, prescriberName)
  )

/** {@link requesterWireOfName}, or `undefined` when the payload names no prescriber. */
const requesterWire = (
  prescriberName: string | undefined
): typeof IdentifierAndReference.ReferenceSchema.Encoded | undefined =>
  prescriberName == null ? undefined : requesterWireOfName(prescriberName)

/**
 * Build the detached R4 `MedicationRequest` **wire** from the decoded
 * prescription, keyed by its id in `ShoppersIdentifierSystem.PrescriptionId`
 * and then carrying its prescription number; the
 * machine `status.type` / label ride `statusReason` and `note`, so nothing is
 * lost. Only slots the payload populates are emitted.
 */
const requestWire = (
  rx: SourcePrescription,
  medication: Record<string, unknown> | undefined
): Record<string, unknown> => {
  const wire: Record<string, unknown> = {
    resourceType: 'MedicationRequest',
    identifier: [
      {
        system: ShoppersIdentifierSystem.PrescriptionId,
        value: rx.id,
      },
      ...(rx.prescriptionNumber == null
        ? []
        : [prescriptionNumberIdentifier(rx.prescriptionNumber)]),
    ],
    status: requestStatus(rx),
    intent: 'order',
    subject: patientReference(rx.patientId),
  }
  if (medication != null) wire['medicationCodeableConcept'] = medication
  const requester = requesterWire(rx.prescriberName)
  if (requester != null) wire['requester'] = requester

  const statusReason = statusReasonWire(rx)
  if (statusReason != null) wire['statusReason'] = statusReason
  // `Annotation.text` is a required FHIR string, so a blank description would
  // fail the request's decode; it is written only when it holds text.
  const labelDescription = rx.status?.labelDescription
  if (labelDescription != null && !FhirString.isBlank(labelDescription)) {
    wire['note'] = [{ text: labelDescription }]
  }

  // The prior rx's number, for a reader: its uuid is unknown, so the reference
  // links to nothing and stays as written through import.
  if (rx.previousPrescription != null) {
    wire['priorPrescription'] = {
      identifier: prescriptionNumberIdentifier(rx.previousPrescription),
    }
  }

  // Only a *past* fill date stands in for `authoredOn` — `nextFillDate` is not a
  // fallback (see this package's AGENTS.md).
  const authoredOn = firstDateTime(rx.lastFillDate)
  if (authoredOn != null) wire['authoredOn'] = authoredOn
  if (rx.direction != null) wire['dosageInstruction'] = [{ text: rx.direction }]

  const dispenseRequest = dispenseRequestWire(rx)
  if (dispenseRequest != null) wire['dispenseRequest'] = dispenseRequest
  return wire
}

/**
 * Build the detached R4 `MedicationDispense` **wire** for one dispense, keyed
 * by its `dispenseId` in `ShoppersIdentifierSystem.DispenseId`; `undefined`
 * when it has no `dispenseId` (so it drops-and-counts). `medication` is the
 * prescription-level concept, built once by the caller and shared.
 */
const dispenseWire = (
  dispense: SourceDispense,
  rx: SourcePrescription,
  medication: Record<string, unknown> | undefined
): Record<string, unknown> | undefined => {
  if (dispense.dispenseId == null) return undefined
  const wire: Record<string, unknown> = {
    resourceType: 'MedicationDispense',
    identifier: [
      {
        system: ShoppersIdentifierSystem.DispenseId,
        value: dispense.dispenseId,
      },
    ],
    status: dispenseStatus(dispense.status),
    subject: patientReference(rx.patientId),
    authorizingPrescription: [
      LogicalReference.makeEncodedReference('MedicationRequest', {
        system: ShoppersIdentifierSystem.PrescriptionId,
        value: rx.id,
      }),
    ],
  }
  if (medication != null) wire['medicationCodeableConcept'] = medication
  if (dispense.quantityDispensed != null && Number.isFinite(dispense.quantityDispensed)) {
    wire['quantity'] = { value: dispense.quantityDispensed }
  }
  if (decodesAsDateTime(dispense.dispenseDate)) wire['whenHandedOver'] = dispense.dispenseDate
  const location = storeReferenceWire(rx)
  if (location != null) wire['location'] = location
  return wire
}

/** The word a fill with no `status` is counted under. */
const NO_STATUS = 'none'

/**
 * The word a status-feed fill's `status` is counted under: a word the
 * decode knows ({@link DISPENSE_STATUS_BY_WORD}), upper-cased as it reads it;
 * `none`; or `CopiedName.OTHER` for any other word, which is never copied.
 */
const fillStatusWordOf = ({ status }: SourceDispense): string =>
  pipe(
    Option.fromNullable(status),
    Option.map((word) => word.toUpperCase()),
    Option.map((upperCased) =>
      DISPENSE_STATUS_BY_WORD.has(upperCased) ? upperCased : CopiedName.OTHER
    ),
    Option.getOrElse(() => NO_STATUS)
  )

/**
 * The word a prescription's `status.type` is counted under: one of
 * {@link PRESCRIPTION_STATUS_TYPES}, `none`, or `CopiedName.OTHER` for any
 * other word, which is never copied.
 */
const statusTypeWordOf = (rx: SourcePrescription): string =>
  pipe(
    Option.fromNullable(rx.status?.type),
    Option.map((type) => (PRESCRIPTION_STATUS_TYPES.includes(type) ? type : CopiedName.OTHER)),
    Option.getOrElse(() => NO_STATUS)
  )

/** Which of `expired` and `archived` a prescription sets, in words: `neither`, one, or `expired and archived`. */
const flagsWordOf = (rx: SourcePrescription): string =>
  Match.value({ expired: rx.expired === true, archived: rx.archived === true }).pipe(
    Match.when({ expired: false, archived: false }, () => 'neither'),
    Match.when({ expired: true, archived: false }, () => 'expired'),
    Match.when({ expired: false, archived: true }, () => 'archived'),
    Match.when({ expired: true, archived: true }, () => 'expired and archived'),
    Match.exhaustive
  )

/** The dispense entries that become fills: decoded, with a `dispenseId`. */
const fillEntriesOf = (rx: SourcePrescription): readonly SourceDispense[] =>
  (rx.dispenses ?? noEntries).decoded.filter(({ dispenseId }) => dispenseId !== undefined)

/** Every date the kind reads and `rx` states: the prescription's three, then each fill's. */
const datesOf = (rx: SourcePrescription): readonly string[] =>
  statedDatesOf([
    rx.expiryDate,
    rx.lastFillDate,
    rx.nextFillDate,
    ...fillEntriesOf(rx).map(({ dispenseDate }) => dispenseDate),
  ])

/**
 * `json` with its `dispenses` flattened as the decode flattens them
 * ({@link flattenDispenses}), so the fields-not-read walk meets each dispense
 * and never names a key of a wrapper: an entry with no
 * `dispenseId`, which may be a wrapper left whole, is left out. Any other
 * body is as it is.
 */
const withFlattenedDispenses = (json: unknown): unknown =>
  Predicate.isRecord(json) && Array.isArray(json['dispenses'])
    ? {
        ...json,
        dispenses: flattenDispenses(json['dispenses']).filter((entry) =>
          Predicate.hasProperty(entry, 'dispenseId')
        ),
      }
    : json

// `dispenseStatus` maps six words; any other, or none, becomes `unknown`.
const fillStatusWords: BodyQuestion = answerableFromPayload(
  DecodeDiagnosticQuestion.make({
    id: 'shoppers/fill-status-words',
    asks: 'Which status words do status-feed fills carry?',
    tells:
      'A fill with any other word, or none, has the status `unknown`. Another word counts under `other`, never shown: an `other` count says the portal writes a word the importer does not know, which the files’ owner can look up in their own capture.',
    // No note: `unknown` is a status R4 has, so such a fill imports as it is.
    expecting: { only: [...DISPENSE_STATUS_BY_WORD.keys()] },
  }),
  SourcePrescription,
  (rx) => DecodeDiagnosticQuestion.countByWord(fillEntriesOf(rx), fillStatusWordOf)
)

// `requestStatus` reads the two flags alone; `status.type` rides `statusReason`.
const prescriptionStatusWords: BodyQuestion = answerableFromPayload(
  DecodeDiagnosticQuestion.make({
    id: 'shoppers/prescription-status-words',
    asks: 'Which `status.type` words do prescriptions carry, beside which of `expired` and `archived`?',
    tells:
      'Whether a cancelled or transferred prescription can be told from a current one. The source calls a prescription current unless one of the two flags is set. A word the source does not know counts under `other`, never shown, for the files’ owner to look up in their own capture.',
  }),
  SourcePrescription,
  (rx) =>
    DecodeDiagnosticQuestion.countByWord(
      [rx],
      (prescription) => `${statusTypeWordOf(prescription)} beside ${flagsWordOf(prescription)}`
    )
)

/** The word the days from a prescription's last fill to its next are counted under. */
const daysToNextFillWordOf = (days: number): string =>
  Match.value(days).pipe(
    Match.when(
      (count) => count < 0,
      () => 'next before last'
    ),
    Match.when(0, () => 'the same day'),
    Match.when(
      (count) => count <= 7,
      () => 'up to 7 days'
    ),
    Match.when(
      (count) => count <= 35,
      () => '8 to 35 days'
    ),
    Match.when(
      (count) => count <= 100,
      () => '36 to 100 days'
    ),
    Match.when(
      (count) => count <= 366,
      () => '101 days to a year'
    ),
    Match.orElse(() => 'more than a year')
  )

// Asked of the body: `supplyDaysPerFillOf` drops a span under a day, so no record shows one.
const supplyLengths: BodyQuestion = answerableFromPayload(
  DecodeDiagnosticQuestion.make({
    id: 'shoppers/supply-lengths',
    asks: 'How long is it from each prescription’s last fill to its next: up to 7 days, 8 to 35, 36 to 100, 101 to a year, or more, or is the next the same day or before the last?',
    tells:
      'Whether the supply worked out from the two dates is a believable one. A next fill before the last, or more than a year after it, suggests a date that stands for none, such as `0001-01-01`: the first gives no supply, the second one of years.',
  }),
  SourcePrescription,
  (rx) =>
    DecodeDiagnosticQuestion.countByWord(Option.toArray(daysToNextFillOf(rx)), daysToNextFillWordOf)
)

/** The prescription-status kind's questions about each body it claims. */
const prescriptionBodyQuestions: readonly BodyQuestion[] = [
  answerableFromPayload(howDatesAreWritten, SourcePrescription, (rx) =>
    DecodeDiagnosticQuestion.countByWord(datesOf(rx), dateSpellingOf)
  ),
  answerableFromPayload(fillEntriesDecode, SourcePrescription, (rx) =>
    fillEntriesAnswerOf(rx.dispenses ?? noEntries)
  ),
  fillStatusWords,
  prescriptionStatusWords,
  supplyLengths,
  answerableFromPayload(fieldsNotRead, SourcePrescription, (_payload, json) =>
    unreadFieldsOf(SourcePrescription, withFlattenedDispenses(json), ['prescription-status'])
  ),
]

/**
 * The exact prescription-status XHR URL (`prescriptionStatusUrlOf`), anchored
 * and pinned to {@link SHOPPERS_API_BASE_URL} + full path with an optional
 * query; only the `<uuid>` path parameter and query vary. Disjoint from the
 * sibling kinds.
 */
const prescriptionStatusUrl = new RegExp(
  `^${EffectRegExp.escape(SHOPPERS_API_BASE_URL)}/prescriptions/[^/?#]+/prescription-status(?:\\?|$)`
)

/**
 * Entity for one Shoppers prescription XHR: the `prescription-status` payload the
 * dashboard fires once **per prescription**. Each is one bespoke JSON object
 * synthesized into one **`MedicationRequest`** plus one **`MedicationDispense`**
 * per `dispenses` entry. A dispense entry that does not decode as a
 * {@link SourceDispense} (a `quantityDispensed` sent as a string, say, or an
 * entry that is not an object), and one with no `dispenseId` (absent or
 * `null`), drops-and-counts via `Effect.logInfo`; the `MedicationRequest` and
 * the other dispenses are still emitted. **No
 * `Patient`** — the subject records come from {@link CustomerResponseKind}, so a
 * run where that XHR fails leaves these `subject` references dangling (tolerated;
 * not FK-enforced).
 */
const PrescriptionResponseKind: HttpResponseKind.HttpResponseKind<FhirResourceWithoutId> =
  HttpResponseKind.make({
    name: 'PrescriptionResponseKind',
    tryRecognize: recognizePortal(portalGetMatcher(prescriptionStatusUrl)),
    bodyQuestions: prescriptionBodyQuestions,
    parse: (response) =>
      Effect.gen(function* () {
        const rx = yield* decodePrescription(JsonFromResponse.asText(response))
        // The drug is named once on the prescription — build the concept once and share it.
        const medication = medicationWire(rx)
        const request = yield* decodeRequest(requestWire(rx, medication))

        const { decoded, undecodable } = rx.dispenses ?? noEntries
        const dispenseWires = Arr.filterMap(decoded, (dispense) =>
          Option.fromNullable(dispenseWire(dispense, rx, medication))
        )
        const withoutId = decoded.length - dispenseWires.length
        const dispenses = yield* Effect.forEach(dispenseWires, (wire) => decodeDispense(wire))
        if (undecodable + withoutId > 0) {
          yield* Effect.logInfo(
            `PrescriptionResponseKind: dropped ${undecodable + withoutId} of ${undecodable + decoded.length} dispense entries (${undecodable} undecodable, ${withoutId} with no dispenseId)`
          )
        }

        return [request, ...dispenses]
      }),
  })

export { PrescriptionResponseKind, SourcePrescription, SourceDispense }
