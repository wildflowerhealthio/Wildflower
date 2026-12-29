import { CopiedName, DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
/**
 * The decode diagnostic questions of a Rexall Be Well capture: what the response
 * kinds here assume of carebook's bodies and records.
 *
 * @remarks
 * The kinds were written against one anonymized capture, whose shapes are
 * real and whose values are stand-ins. Questions are asked from two places:
 *
 * - **a response body** as parsed JSON (each kind's `bodyQuestions`), before
 *   the STU3 schemas drop what they do not read and the promotions stamp
 *   what the capture left bare;
 * - **the source's records**, response by response
 *   (`rexallBeWellSource.questions`), as the import plan will see them.
 *   Carebook's records keep most of their extensions, and a promotion that
 *   does not land leaves its extension behind, so much can be asked of the
 *   finished records.
 *
 * **A fill is a fill of a prescription** when its `authorizingPrescription`
 * names the prescription by its key, as promotion links it, or when the
 * fill's own carebook id is the prescription's, as a request and its
 * dispense share one in the capture ({@link prescriptionIdsOfFill}); one
 * entered in error is a fill of none. The questions about prescriptions with
 * fills use that one rule; two more ask how often each link holds, of every
 * fill, one entered in error included.
 *
 * @packageDocumentation
 */
import { FhirJson, ServerRecord } from '@wildflowerhealthio/fhir-r4-source'
import {
  Coding,
  DateTimeInstantFromSelfSchema,
  Duration,
  Extension,
  type FhirDateTime,
  FhirString,
  type IdentifierAndReference,
  SimpleQuantity,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithoutId, isOfResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { MedicationDispense, MedicationRequest } from '@wildflowerhealthio/fhir-stu3-as-r4/schemas'
import type { SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'
import {
  Array as Arr,
  DateTime,
  Equivalence,
  identity,
  Match,
  Option,
  pipe,
  Predicate,
  Schema,
} from 'effect'

import {
  CarebookCodingSystem,
  CarebookExtension,
  REXALL_SYSTEM_SOURCE,
  RequestTypeCode,
} from './carebook.ts'
import {
  containedMedicationCodesOf,
  linkedMedicationOf,
  strengthsReadOf,
} from './promote/contained-medication.ts'
import { canonicalDinsOf } from './promote/din.ts'
import { linksToRexallStore } from './promote/pharmacy-location.ts'
import { isBareQuantity } from './promote/supply-days.ts'
import { WireCodeableConcept, type WireCoding } from './promote/wire.ts'
import { REXALL_STU3_BASE_URL } from './tunnel-url.ts'

/** A question answered from one response's body, as parsed JSON. */
type BodyQuestion = DecodeDiagnosticQuestion.Answerable<unknown>

/** A carebook response's records, beside the request its kind claimed. */
type CarebookResponse = SourceDescriptor.ResponseResources<FhirResourceWithoutId>

/** A question answered from the source's records, one response at a time. */
type RecordsQuestion = DecodeDiagnosticQuestion.Answerable<readonly CarebookResponse[]>

/** A prescription as the source gives it back: promoted and detached. */
type Prescription = Extract<FhirResourceWithoutId, { readonly resourceType: 'MedicationRequest' }>

/** A fill as the source gives it back: promoted and detached. */
type Fill = Extract<FhirResourceWithoutId, { readonly resourceType: 'MedicationDispense' }>

const isPrescription = isOfResourceType('MedicationRequest')

const isFill = isOfResourceType('MedicationDispense')

const isPrescriptionOrFill = Predicate.or(isPrescription, isFill)

const isPatient = isOfResourceType('Patient')

// ---------------------------------------------------------------------------
// Asked of a medication list's body
// ---------------------------------------------------------------------------

/** What the page questions read of a searchset: its total, its entries and its links' relations. */
const LooseSearchsetPage = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  total: Schema.optionalWith(Schema.Number, { nullable: true, as: 'Option' }),
  entry: Schema.optionalWith(Schema.Array(Schema.Unknown), { nullable: true, default: () => [] }),
  link: Schema.optionalWith(
    Schema.Array(Schema.Struct({ relation: Schema.optional(Schema.NullOr(Schema.String)) })),
    { nullable: true, default: () => [] }
  ),
})

type LooseSearchsetPage = typeof LooseSearchsetPage.Type

const decodeLooseSearchsetPage = Schema.decodeUnknownOption(LooseSearchsetPage)

/** Whether a searchset links to a next page, so it is one page of several. */
const hasNextPage = ({ link }: LooseSearchsetPage): boolean =>
  link.some(({ relation }) => relation === 'next')

// `medication-list-response-kind.ts` reads the entries and never `link`. The
// list is fetched with `_count=2147483646`, one page by design, so a `next`
// link is the sign of a list cut short; `total` is not, as `tells` says.
const listsAreWhole: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/lists-are-whole',
    asks: 'Is each medication list a single page, with no next page?',
    tells:
      'A list that is one page of several imports as the whole record, unless the files hold its other pages too, which one body cannot say. Its `total` is no test: the sample capture’s was 91 against 12 entries on its one page.',
    expecting: {
      only: [DecodeDiagnosticQuestion.YES],
      reviewerNote:
        'The pharmacy’s list in these files is one page of a longer one, so some prescriptions and fills may be missing.',
    },
  }),
  (json) =>
    DecodeDiagnosticQuestion.countYesOrNo(
      Option.toArray(decodeLooseSearchsetPage(json)),
      Predicate.not(hasNextPage)
    )
)

/** How a searchset's `total` compares with the entries it holds, as a word. */
const totalBesideEntriesOf = ({ total, entry }: LooseSearchsetPage): string =>
  pipe(
    total,
    Option.map((stated) =>
      Match.value(stated - entry.length).pipe(
        Match.when(0, () => 'equal'),
        Match.when(
          (difference) => difference > 0,
          () => 'more'
        ),
        Match.orElse(() => 'fewer')
      )
    ),
    Option.getOrElse(() => 'no total')
  )

const listTotalsAndEntries: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/list-totals-and-entries',
    asks: 'How does each medication list’s total compare with its entries: equal, more, fewer, or no total?',
    tells:
      'What carebook’s `total` counts is not known; this shows whether it ever equals the entries a list holds.',
  }),
  (json) =>
    DecodeDiagnosticQuestion.countByWord(
      Option.toArray(decodeLooseSearchsetPage(json)),
      totalBesideEntriesOf
    )
)

// `medication-list-response-kind.ts` keeps requests and dispenses and logs a count of the rest.
// Whether a real list holds its Location and other types is still open (AGENTS.md).
const listEntriesByType: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/list-entries-by-type',
    asks: 'Which resource types do medication list entries hold?',
    tells:
      'Any type but MedicationRequest and MedicationDispense is dropped; an Immunization or a Location with the store’s real name would be lost.',
  }),
  (json) =>
    DecodeDiagnosticQuestion.countByWord(
      Option.getOrElse(FhirJson.bundledResourcesIn(json), () => []),
      FhirJson.showableTypeOf
    )
)

/** Shared by the list and profile kinds, so the archive sums their answers as one. */
const fieldsNotRead = DecodeDiagnosticQuestion.make({
  id: 'rexall/fields-not-read',
  asks: 'Which fields of a prescription, a fill and the profile does no schema read?',
  tells:
    'Whether carebook sends a structured dosage, a substitution, a performer, a phone or a gender, none of which is read. Nothing under a contained resource is named, and a profile’s `related` is counted whole.',
})

// The STU3 schemas are "just enough": `dosageInstruction`, `substitution`, `performer` and more
// are not modelled. Each path starts with the resource's type, as the FHIR server source's do.
const fieldsNotReadInListEntries: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  fieldsNotRead,
  (json) =>
    DecodeDiagnosticQuestion.sumOfAnswers(
      FhirJson.unreadFieldsOfTypeIn('MedicationRequest', MedicationRequest.Schema, json),
      FhirJson.unreadFieldsOfTypeIn('MedicationDispense', MedicationDispense.Schema, json)
    )
)

/** What the supply question reads of a prescription: its `expectedSupplyDuration`. */
const LoosePrescriptionSupplyDuration = Schema.Struct({
  dispenseRequest: Schema.optionalWith(
    Schema.Struct({
      expectedSupplyDuration: Schema.optionalWith(Duration.Schema, {
        nullable: true,
        as: 'Option',
      }),
    }),
    { nullable: true, as: 'Option' }
  ),
})

/** What the supply question reads of a fill: its `daysSupply`. */
const LooseFillSupplyDuration = Schema.Struct({
  daysSupply: Schema.optionalWith(SimpleQuantity.Schema, { nullable: true, as: 'Option' }),
})

const decodeLoosePrescriptionSupplyDuration = Schema.decodeUnknownOption(
  LoosePrescriptionSupplyDuration
)

const decodeLooseFillSupplyDuration = Schema.decodeUnknownOption(LooseFillSupplyDuration)

/** A supply duration as the body wrote it, read through the schema its record holds it with. */
type SupplyDuration = typeof Duration.Schema.Type | typeof SimpleQuantity.Schema.Type

/** The supply durations with a value that a body's prescriptions and fills hold. */
const supplyDurationsOf = (json: unknown): readonly SupplyDuration[] =>
  [
    ...FhirJson.resourcesOfTypeIn('MedicationRequest', json).flatMap(
      (prescription): readonly SupplyDuration[] =>
        pipe(
          decodeLoosePrescriptionSupplyDuration(prescription),
          Option.flatMap(({ dispenseRequest }) => dispenseRequest),
          Option.flatMap(({ expectedSupplyDuration }) => expectedSupplyDuration),
          Option.toArray
        )
    ),
    ...FhirJson.resourcesOfTypeIn('MedicationDispense', json).flatMap(
      (fill): readonly SupplyDuration[] =>
        pipe(
          decodeLooseFillSupplyDuration(fill),
          Option.flatMap(({ daysSupply }) => daysSupply),
          Option.toArray
        )
    ),
  ].filter(({ value }) => value !== null)

// `promote/supply-days.ts` stamps a day unit on a bare duration; asked of the body, since
// after the promotion no duration is bare.
const supplyDurationsStateAUnit: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/supply-durations-state-a-unit',
    asks: 'Does each supply duration state its unit?',
    tells: 'How many durations are taken to be days because they say nothing.',
  }),
  (json) =>
    DecodeDiagnosticQuestion.countYesOrNo(supplyDurationsOf(json), Predicate.not(isBareQuantity))
)

/** What the medication question reads of a prescription: its inline concept and what it contains. */
const LooseInlineAndContainedMedication = Schema.Struct({
  medicationCodeableConcept: Schema.optionalWith(WireCodeableConcept, {
    nullable: true,
    as: 'Option',
  }),
  contained: Schema.optionalWith(Schema.Array(Schema.Unknown), { default: () => [] }),
})

const decodeLooseInlineAndContainedMedication = Schema.decodeUnknownOption(
  LooseInlineAndContainedMedication
)

/** Two codings are one code when their systems and codes are written alike. */
const sameCode: Equivalence.Equivalence<WireCoding> = Equivalence.struct({
  system: Option.getEquivalence(Equivalence.string),
  code: Option.getEquivalence(Equivalence.string),
})

/** The codings of a raw concept; none when it has no `coding`. */
const codingsOf = ({ coding }: WireCodeableConcept): readonly WireCoding[] =>
  Option.getOrElse(coding, () => [])

/** A prescription's inline concept beside the `code` of the contained Medication the link would point at. */
interface InlineBesideLinked {
  readonly inline: WireCodeableConcept
  readonly linked: WireCodeableConcept
}

/** A body prescription's {@link InlineBesideLinked}, when it has both and the inline one has a code. */
const inlineBesideLinkedOf = (prescription: unknown): Option.Option<InlineBesideLinked> =>
  pipe(
    decodeLooseInlineAndContainedMedication(prescription),
    Option.flatMap(({ medicationCodeableConcept, contained }) =>
      Option.all({
        inline: medicationCodeableConcept,
        linked: Option.map(linkedMedicationOf(contained), ({ code }) => code),
      })
    ),
    Option.filter(({ inline }) => Arr.isNonEmptyReadonlyArray(codingsOf(inline)))
  )

/** Whether every inline code is among the linked Medication's, so the link loses none. */
const linkedHasInlineCodes = ({ inline, linked }: InlineBesideLinked): boolean =>
  codingsOf(inline).every((coding) => Arr.containsWith(sameCode)(codingsOf(linked), coding))

// `promote/contained-medication.ts` points `medication[x]` at the first linkable contained
// Medication and drops the inline concept; asked of the body, where both are still there.
const containedMedicationMatchesTheInlineOne: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/contained-medication-matches-the-inline-one',
    asks: 'Does each prescription’s contained medication have the codes of its inline medication?',
    tells: 'Where not, the inline codes are lost; only its label is kept.',
    expecting: { only: [DecodeDiagnosticQuestion.YES] },
  }),
  (json) =>
    DecodeDiagnosticQuestion.countYesOrNo(
      Arr.filterMap(FhirJson.resourcesOfTypeIn('MedicationRequest', json), inlineBesideLinkedOf),
      linkedHasInlineCodes
    )
)

/** What the directions question reads of a prescription: whether it has a note and a dosage. */
const LooseDirectionsWritten = Schema.Struct({
  note: Schema.optionalWith(Schema.Array(Schema.Unknown), { nullable: true, default: () => [] }),
  dosageInstruction: Schema.optionalWith(Schema.Array(Schema.Unknown), {
    nullable: true,
    default: () => [],
  }),
})

const decodeLooseDirectionsWritten = Schema.decodeUnknownOption(LooseDirectionsWritten)

// The capture's `note[0].text` is the sig. Asked of the body: the STU3 schema does not
// read `dosageInstruction`, so every record has none.
const notedPrescriptionsStateADosage: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/noted-prescriptions-state-a-dosage',
    asks: 'Does each prescription with a note also state a dosage instruction?',
    tells: 'How many prescriptions carry their directions only as a note.',
  }),
  (json) =>
    DecodeDiagnosticQuestion.countYesOrNo(
      Arr.filterMap(FhirJson.resourcesOfTypeIn('MedicationRequest', json), (prescription) =>
        decodeLooseDirectionsWritten(prescription)
      ).filter(({ note }) => Arr.isNonEmptyReadonlyArray(note)),
      ({ dosageInstruction }) => Arr.isNonEmptyReadonlyArray(dosageInstruction)
    )
)

/** The questions asked of each medication list body. */
const ofMedicationListBodies: readonly BodyQuestion[] = [
  listsAreWhole,
  listTotalsAndEntries,
  listEntriesByType,
  fieldsNotReadInListEntries,
  supplyDurationsStateAUnit,
  containedMedicationMatchesTheInlineOne,
  notedPrescriptionsStateADosage,
]

// ---------------------------------------------------------------------------
// Asked of the source's records
// ---------------------------------------------------------------------------

/** Every record of every response, in archive order. */
const recordsOf = (responses: readonly CarebookResponse[]): readonly FhirResourceWithoutId[] =>
  responses.flatMap(({ resources }) => resources)

/** Carebook's id of a record: the id its key holds. */
const carebookIdOf = (record: FhirResourceWithoutId): Option.Option<string> =>
  ServerRecord.serverIdOf(REXALL_STU3_BASE_URL, record)

/** The carebook ids of `records`, a record with no key left out. */
const carebookIdsIn = (records: readonly FhirResourceWithoutId[]): ReadonlySet<string> =>
  new Set(Arr.filterMap(records, carebookIdOf))

/** The carebook id of the `resourceType` record `reference` names by its key. */
const carebookIdNamedBy = (
  resourceType: 'MedicationRequest' | 'Patient',
  reference: IdentifierAndReference.ReferenceType
): Option.Option<string> =>
  pipe(
    Option.some(reference),
    Option.filter(
      ({ type }) =>
        type === resourceType && ServerRecord.namesByServerKey(REXALL_STU3_BASE_URL, reference)
    ),
    Option.flatMapNullable(({ identifier }) => identifier?.value)
  )

/**
 * The carebook ids of the prescriptions `fill`'s `authorizingPrescription`
 * names. `promote/authorizing-prescription.ts` made each entry carebook marks
 * as the order or a refill a reference to the request, which detaching left
 * naming it by its key. An entry with neither mark links to nothing in the
 * import, so it names none.
 */
const namedPrescriptionIdsOf = (fill: Fill): readonly string[] =>
  Arr.filterMap(fill.authorizingPrescription, (reference) =>
    carebookIdNamedBy('MedicationRequest', reference)
  )

/**
 * The carebook ids of the prescriptions `fill` is a fill of: those its
 * `authorizingPrescription` names, and its own id, which a request and its
 * dispense share in the capture.
 */
const prescriptionIdsOfFill = (fill: Fill): readonly string[] => [
  ...namedPrescriptionIdsOf(fill),
  ...Option.toArray(carebookIdOf(fill)),
]

/** Whether `fill` was a fill at all: one entered in error never was. */
const isNotInError = ({ status }: Fill): boolean => status !== 'entered-in-error'

/** The carebook ids of every prescription some fill of `records` is a fill of, one entered in error aside. */
const filledPrescriptionIdsOf = (records: readonly FhirResourceWithoutId[]): ReadonlySet<string> =>
  new Set(records.filter(isFill).filter(isNotInError).flatMap(prescriptionIdsOfFill))

/** Whether `prescription` is among `filledIds`, so a fill in the files is a fill of it. */
const hasFillAmong =
  (filledIds: ReadonlySet<string>) =>
  (prescription: Prescription): boolean =>
    Option.exists(carebookIdOf(prescription), (id) => filledIds.has(id))

// `promote/medication-request.ts` reads carebook's `do-not-perform` as R4 `doNotPerform`,
// on the belief that it means what R4's does.
const doNotPerformPrescriptionsHaveNoFill: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/do-not-perform-prescriptions-have-no-fill',
    asks: 'Is each prescription marked do-not-perform without a fill, in files where some prescription has one?',
    tells:
      'A fill under an order not to give the drug means carebook’s flag means something else, and the record says the reverse of the truth.',
    expecting: { only: [DecodeDiagnosticQuestion.YES] },
  }),
  (responses) => {
    const records = recordsOf(responses)
    const prescriptions = records.filter(isPrescription)
    const hasFill = hasFillAmong(filledPrescriptionIdsOf(records))
    // With no fill tied to any prescription, having none says nothing of the flag.
    return DecodeDiagnosticQuestion.countYesOrNo(
      prescriptions.some(hasFill)
        ? prescriptions.filter(({ doNotPerform }) => doNotPerform === true)
        : [],
      Predicate.not(hasFill)
    )
  }
)

// The first of the two links `prescriptionIdsOfFill` reads.
const fillsNameTheirPrescription: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/fills-name-their-prescription',
    asks: 'Does each fill’s authorizing prescription name a prescription in the files?',
    tells:
      'How often the import links a fill to its prescription. Carebook writes the link as a reference to a record it does not serve, beside the prescription’s id; only an entry it marks as the order or a refill is linked.',
  }),
  (responses) => {
    const records = recordsOf(responses)
    const prescriptionIds = carebookIdsIn(records.filter(isPrescription))
    return DecodeDiagnosticQuestion.countYesOrNo(records.filter(isFill), (fill) =>
      namedPrescriptionIdsOf(fill).some((id) => prescriptionIds.has(id))
    )
  }
)

// The second of the two links `prescriptionIdsOfFill` reads.
const fillsShareTheirPrescriptionsId: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/fills-share-their-prescriptions-id',
    asks: 'Does each fill have the id of a prescription in the files?',
    tells:
      'How often a fill and its prescription share one carebook id, as a request and its dispense did in the capture.',
  }),
  (responses) => {
    const records = recordsOf(responses)
    const prescriptionIds = carebookIdsIn(records.filter(isPrescription))
    return DecodeDiagnosticQuestion.countYesOrNo(records.filter(isFill), (fill) =>
      Option.exists(carebookIdOf(fill), (id) => prescriptionIds.has(id))
    )
  }
)

/** Reads a decoded `dateTime` slot, an extension's `valueDateTime` too: the instant it holds; `None` for a date alone or an empty slot. */
const decodeInstant = Schema.decodeUnknownOption(DateTimeInstantFromSelfSchema)

/** The fill's estimated pick-up time, from the `estimated-pick-up` extension promotion leaves. */
const estimatedPickUpOf = (fill: Fill): Option.Option<DateTime.DateTime> =>
  pipe(
    Arr.findFirst(fill.extension, Extension.hasUrl(CarebookExtension.DispenseEstimatedPickUp)),
    Option.flatMap(({ valueDateTime }) => decodeInstant(valueDateTime))
  )

// The capture's `whenHandedOver` was byte-equal to the `estimated-pick-up` extension.
const handOverTimesAreTheEstimate: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/hand-over-times-are-the-estimate',
    asks: 'Is each fill’s hand-over time its estimated pick-up time?',
    tells: 'How many hand-over times are an estimate shown as fact.',
  }),
  (responses) =>
    DecodeDiagnosticQuestion.countYesOrNo(
      Arr.filterMap(recordsOf(responses).filter(isFill), (fill) =>
        Option.all({
          handedOver: decodeInstant(fill.whenHandedOver),
          estimated: estimatedPickUpOf(fill),
        })
      ),
      ({ handedOver, estimated }) => DateTime.Equivalence(estimated, handedOver)
    )
)

/** The six-hour band of the day, read as UTC, that `instant` falls in. */
const utcHourBandOf = (instant: DateTime.DateTime): string =>
  Match.value(DateTime.getPartUtc(instant, 'hours')).pipe(
    Match.when(
      (hour) => hour < 6,
      () => '0 to 5'
    ),
    Match.when(
      (hour) => hour < 12,
      () => '6 to 11'
    ),
    Match.when(
      (hour) => hour < 18,
      () => '12 to 17'
    ),
    Match.orElse(() => '18 to 23')
  )

/** How many of `dateTimes` fall in each six-hour band of the day, read as UTC; an absent one, or a date alone, is not looked at. */
const countByUtcHourBand = (
  dateTimes: readonly (FhirDateTime.Type | null)[]
): DecodeDiagnosticQuestion.Answer =>
  DecodeDiagnosticQuestion.countByWord(Arr.filter(dateTimes, DateTime.isDateTime), utcHourBandOf)

// Every dialect timestamp says `+00:00`; the pharmacy's zone is in
// `medication-processor-timezone`, carried and never applied.
const preparedHoursInUtc: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/prepared-hours-in-utc',
    asks: 'In which hours of the day, read as UTC, are fills prepared: 0 to 5, 6 to 11, 12 to 17, or 18 to 23?',
    tells:
      'A fill’s prepared time is when the customer asked for it, at any hour, so its bands show when people ask more than which zone the times are in.',
  }),
  (responses) =>
    countByUtcHourBand(
      recordsOf(responses)
        .filter(isFill)
        .map(({ whenPrepared }) => whenPrepared)
    )
)

const handOverHoursInUtc: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/hand-over-hours-in-utc',
    asks: 'In which hours of the day, read as UTC, are fills handed over: 0 to 5, 6 to 11, 12 to 17, or 18 to 23?',
    tells:
      'A fill’s hand-over time is the pharmacy’s estimated pick-up, within store hours. In UTC, Canadian store hours fall mostly from 12 on, so many hand-overs from 6 to 11 mean local times labelled UTC.',
  }),
  (responses) =>
    countByUtcHourBand(
      recordsOf(responses)
        .filter(isFill)
        .map(({ whenHandedOver }) => whenHandedOver)
    )
)

/** The carebook id of the Patient a prescription or fill names as its subject, by its key. */
const subjectIdOf = ({ subject }: Prescription | Fill): Option.Option<string> =>
  Option.flatMap(Option.fromNullable(subject), (reference) =>
    carebookIdNamedBy('Patient', reference)
  )

// `tunnel-url.ts` and the profile kind take every subject to be the profile’s person. Asked
// only of files that hold a profile: with none, there is no one to compare with.
const subjectsAreTheProfilesPerson: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/subjects-are-the-profiles-person',
    asks: 'Does each prescription and fill name the person of a profile in the files?',
    tells:
      'Any other is about a dependant, or the profile’s id is not the id carebook uses, or its subject is a literal that detaching left as written.',
    expecting: { only: [DecodeDiagnosticQuestion.YES] },
  }),
  (responses) => {
    const records = recordsOf(responses)
    const profileIds = carebookIdsIn(records.filter(isPatient))
    return DecodeDiagnosticQuestion.countYesOrNo(
      profileIds.size === 0 ? [] : records.filter(isPrescriptionOrFill),
      (prescriptionOrFill) =>
        Option.exists(subjectIdOf(prescriptionOrFill), (id) => profileIds.has(id))
    )
  }
)

/** A DIN as Health Canada writes it: eight digits. */
const DIN_SHAPE = /^\d{8}$/

// `promote/din.ts` copies the vendor DIN under the Health Canada system with no test of its shape.
const dinsAreEightDigits: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/dins-are-eight-digits',
    asks: 'Is each DIN eight digits?',
    tells:
      'Any other is a compound’s number recorded as a DIN, or a DIN whose leading zero was dropped, leaving seven digits. A natural product’s number is eight digits too, so it counts as yes.',
    expecting: { only: [DecodeDiagnosticQuestion.YES] },
  }),
  (responses) =>
    DecodeDiagnosticQuestion.countYesOrNo(
      recordsOf(responses)
        .filter(isPrescriptionOrFill)
        .flatMap(({ medicationCodeableConcept, contained }) =>
          canonicalDinsOf({
            medicationCodeableConcept,
            containedMedicationCodes: containedMedicationCodesOf(contained),
          })
        ),
      (din) => DIN_SHAPE.test(din)
    )
)

/** Decodes a decoded extension's `valueString` slot: the string it holds, if it holds one. */
const decodeString = Schema.decodeUnknownOption(Schema.String)

/** The word of a store named by number with no source system beside it. */
const NO_SOURCE_SYSTEM = 'none'

/** The urls of the `external-store-id` extensions, a request's and a dispense's. */
const EXTERNAL_STORE_ID_URLS: readonly string[] = [
  CarebookExtension.RequestExternalStoreId,
  CarebookExtension.DispenseExternalStoreId,
]

/** The reference to the pharmacy a prescription or fill was dispensed at, as promotion left it. */
const pharmacyLocationOf = (
  prescriptionOrFill: Prescription | Fill
): IdentifierAndReference.ReferenceType | null =>
  isFill(prescriptionOrFill)
    ? prescriptionOrFill.location
    : (prescriptionOrFill.dispenseRequest?.performer ?? null)

/**
 * Whether a prescription or fill names a store: a store number left as an
 * extension, or a store link promoted from one. A source system alone, or
 * beside a blank store number, names no store.
 */
const namesStore = (prescriptionOrFill: Prescription | Fill): boolean =>
  prescriptionOrFill.extension.some(
    ({ url, valueString }) =>
      EXTERNAL_STORE_ID_URLS.includes(url) &&
      Option.exists(decodeString(valueString), Predicate.not(FhirString.isBlank))
  ) || linksToRexallStore(pharmacyLocationOf(prescriptionOrFill))

/**
 * The source system of the store a prescription or fill names, as a word:
 * what a leftover `external-system-source` says (`RexallPharmacy` or
 * `other`), else Rexall's when the store pair was promoted to a store link,
 * which it is only for a Rexall store, else `none`.
 */
const storeSourceSystemOf = (prescriptionOrFill: Prescription | Fill): string =>
  pipe(
    Arr.findFirst(
      prescriptionOrFill.extension,
      Extension.hasUrl(CarebookExtension.ExternalSystemSource)
    ),
    Option.flatMap(({ valueString }) => decodeString(valueString)),
    Option.map((sourceSystem) =>
      sourceSystem === REXALL_SYSTEM_SOURCE ? REXALL_SYSTEM_SOURCE : CopiedName.OTHER
    ),
    Option.orElse(() =>
      Option.liftPredicate(REXALL_SYSTEM_SOURCE, () =>
        linksToRexallStore(pharmacyLocationOf(prescriptionOrFill))
      )
    ),
    Option.getOrElse(() => NO_SOURCE_SYSTEM)
  )

// `promote/pharmacy-location.ts` links a store only when the source system is `RexallPharmacy`.
const storeSourceSystems: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/store-source-systems',
    asks: 'Which source system does each store a prescription or fill names carry: RexallPharmacy, another, or none?',
    tells:
      'A store under any other system, or under none, gets no link and no name. Nor does one of a prescription with no dispense request, which counts under its system all the same.',
    expecting: { only: [REXALL_SYSTEM_SOURCE] },
  }),
  (responses) =>
    DecodeDiagnosticQuestion.countByWord(
      recordsOf(responses).filter(isPrescriptionOrFill).filter(namesStore),
      storeSourceSystemOf
    )
)

// `promote/strength-ratio.ts` reads `<number> <unit>` only, by design: `1,000 mg`, a percent,
// `5 mg/5 mL` and `as directed` stay an extension.
const strengthsParse: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/strengths-parse',
    asks: 'Does each medication’s strength read as one number and a unit?',
    tells:
      'How many strengths are left as text, as one with a comma, a percent, a volume or no number is by design. A medication with no code is not looked at.',
  }),
  (responses) =>
    DecodeDiagnosticQuestion.countYesOrNo(
      recordsOf(responses)
        .filter(isPrescriptionOrFill)
        .flatMap(({ contained }) => strengthsReadOf(contained)),
      identity
    )
)

const isKnownRequestType = Schema.is(Schema.Literal(RequestTypeCode.Fill, RequestTypeCode.Refill))

/** The request types a prescription's categories carry, as words. */
const requestTypeWordsOf = ({ category }: Prescription): readonly string[] =>
  category
    .flatMap(({ coding }) => coding)
    .filter(Coding.isInSystem(CarebookCodingSystem.RequestType))
    .map(({ code }) => (isKnownRequestType(code) ? code : CopiedName.OTHER))

// `promote/medication-request.ts` appends `request-type` to `category`, whatever its code.
const requestTypes: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/request-types',
    asks: 'Which request types do prescriptions carry?',
    tells: 'The types beyond `fill` and `refill`, each of which becomes a category.',
    expecting: { only: [RequestTypeCode.Fill, RequestTypeCode.Refill] },
  }),
  (responses) =>
    DecodeDiagnosticQuestion.countByWord(
      recordsOf(responses).filter(isPrescription).flatMap(requestTypeWordsOf),
      identity
    )
)

// Carebook's statuses pass through unmapped; the STU3 schema holds them to its own list.
const prescriptionStatusByFill: RecordsQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'rexall/prescription-status-by-fill',
    asks: 'Which statuses do prescriptions carry, with and without a fill?',
    tells: 'What carebook means by `completed` and `active`, which pass through unmapped.',
  }),
  (responses) => {
    const records = recordsOf(responses)
    const hasFill = hasFillAmong(filledPrescriptionIdsOf(records))
    return DecodeDiagnosticQuestion.countByWord(
      records.filter(isPrescription),
      (prescription) =>
        `${prescription.status} ${hasFill(prescription) ? 'with a fill' : 'without a fill'}`
    )
  }
)

/** The questions asked of the source's records, response by response. */
const ofRexallRecords: readonly RecordsQuestion[] = [
  doNotPerformPrescriptionsHaveNoFill,
  fillsNameTheirPrescription,
  fillsShareTheirPrescriptionsId,
  handOverTimesAreTheEstimate,
  preparedHoursInUtc,
  handOverHoursInUtc,
  subjectsAreTheProfilesPerson,
  dinsAreEightDigits,
  storeSourceSystems,
  strengthsParse,
  requestTypes,
  prescriptionStatusByFill,
]

export { fieldsNotRead, ofMedicationListBodies, ofRexallRecords }
