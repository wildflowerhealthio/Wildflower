/**
 * The Shoppers Drug Mart source's decode diagnostic questions about its resources,
 * answered from each response it claimed (`SourceDescriptor.questions`).
 *
 * @remarks
 * The response kinds were written against synthetic captures. A question
 * states an expectation where they depend on the answer and it is believed
 * true. A shortcut the source is known to take, such as dating a
 * prescription by its latest fill, is asked with no expectation: its count
 * is worth knowing, and a reviewer's note on every import would say nothing
 * about their files.
 *
 * Two groups, by what answers them:
 *
 * - **each response's resources**, before `mergeShoppersResources` makes one
 *   fill of the two feeds' accounts of it: what the two feeds say of one
 *   fill, which the merge keeps one of;
 * - **the source's resources** as the import holds them, the source's own
 *   merge applied (`mergedResourcesOf`), so a fill both feeds hold is one
 *   fill.
 *
 * The questions answered from one body, before its schema drops what it
 * does not read, are each kind's `bodyQuestions`.
 *
 * @packageDocumentation
 */
import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { CanadianCodingSystem, CodeableConcept } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithoutId,
  FhirResourceSchema,
  isOfResourceType,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import type { SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, DateTime, Equal, identity, Match, Option, pipe, Schema } from 'effect'

import { canBeOneDay, wholeDaysBetween } from './dates.ts'
import { isFromHistoryFeed, mergedResourcesOf, recordKeyOf } from './merge-resources.ts'
import { prescriptionNumberOf } from './shoppers.ts'

/** One response the source's kinds claimed, beside the resources it held. */
type ShoppersResponse = SourceDescriptor.ResponseResources<FhirResourceWithoutId>

/** A question answered from the source's resources, response by response. */
type SourceQuestion = DecodeDiagnosticQuestion.Answerable<readonly ShoppersResponse[]>

const isMedicationDispense = isOfResourceType('MedicationDispense')

const isMedicationRequest = isOfResourceType('MedicationRequest')

type Fill = Extract<FhirResourceWithoutId, { readonly resourceType: 'MedicationDispense' }>

type Prescription = Extract<FhirResourceWithoutId, { readonly resourceType: 'MedicationRequest' }>

/** The DIN a prescription or fill is coded with: its one coding under the DIN system. */
const dinOf = ({ medicationCodeableConcept }: Fill | Prescription): Option.Option<string> =>
  pipe(
    Option.fromNullable(medicationCodeableConcept),
    Option.flatMap((concept) => CodeableConcept.onlyCodingIn(concept, CanadianCodingSystem.Din)),
    Option.flatMapNullable(({ code }) => code)
  )

/** The key of the prescription a fill names as its `authorizingPrescription`. */
const prescriptionKeyOf = ({
  authorizingPrescription,
}: Fill): Option.Option<LogicalReference.Key> =>
  pipe(
    Arr.head(authorizingPrescription),
    Option.flatMap(LogicalReference.tryFromReference),
    Option.map(LogicalReference.key)
  )

/** Which of the two prescription feeds a fill's copy came from. */
type Feed = 'status feed' | 'history feed'

/** One response's copy of a fill: the fill's key, the feed it came from, and the copy. */
interface FillCopy {
  readonly key: LogicalReference.Key
  readonly feed: Feed
  readonly fill: Fill
}

/** Every copy of a fill the responses hold, in archive order, before the merge. */
const fillCopiesOf = (responses: readonly ShoppersResponse[]): readonly FillCopy[] =>
  Arr.filterMap(
    responses.flatMap(({ resources }) => resources.filter(isMedicationDispense)),
    (fill) =>
      Option.map(recordKeyOf(fill), (key): FillCopy => ({
        key,
        feed: isFromHistoryFeed(fill) ? 'history feed' : 'status feed',
        fill,
      }))
  )

/** The day `instant` falls on in UTC, as `2026-10-02`: how two feeds' dates are compared. */
const dayInUtcOf = (instant: DateTime.Utc): string => DateTime.formatIsoDate(instant)

/** A fill both feeds hold, as the last copy each gave of it. */
interface FillInBothFeeds {
  readonly statusFeedCopy: Fill
  readonly historyFeedCopy: Fill
}

/** The last copy `feed` gave of a fill, among `copies` of it. */
const lastCopyFrom = (copies: readonly FillCopy[], feed: Feed): Option.Option<Fill> =>
  Option.map(
    Arr.findLast(copies, (copy) => copy.feed === feed),
    ({ fill }) => fill
  )

/** Each fill both feeds hold. */
const fillsInBothFeedsOf = (copies: readonly FillCopy[]): readonly FillInBothFeeds[] =>
  Arr.filterMap(
    groupInOrder(copies, ({ key }) => key),
    ({ items }) =>
      Option.all({
        statusFeedCopy: lastCopyFrom(items, 'status feed'),
        historyFeedCopy: lastCopyFrom(items, 'history feed'),
      })
  )

/** Whether `agree` holds of a value both feeds state; `None` where either feed leaves it out. */
const agreementOn = <A>(
  inStatusFeed: A | null | undefined,
  inHistoryFeed: A | null | undefined,
  agree: (statusFeedValue: A, historyFeedValue: A) => boolean
): Option.Option<boolean> =>
  Option.zipWith(Option.fromNullable(inStatusFeed), Option.fromNullable(inHistoryFeed), agree)

/**
 * Whether the two feeds agree on the quantity and the day a fill was handed
 * over, of those both state; `None` when they state neither.
 */
const feedsAgreeOn = ({
  statusFeedCopy,
  historyFeedCopy,
}: FillInBothFeeds): Option.Option<boolean> => {
  const agreements = Arr.getSomes([
    agreementOn(statusFeedCopy.quantity?.value, historyFeedCopy.quantity?.value, Object.is),
    agreementOn(statusFeedCopy.whenHandedOver, historyFeedCopy.whenHandedOver, canBeOneDay),
  ])
  return Option.liftPredicate(agreements, Arr.isNonEmptyReadonlyArray).pipe(
    Option.map((stated) => stated.every(identity))
  )
}

const isSameResource: (left: FhirResourceWithoutId, right: FhirResourceWithoutId) => boolean =
  Schema.equivalence(FhirResourceSchema)

/** The copies of each fill that one feed holds more than once, grouped by feed and key. */
const fillsHeldTwiceInOneFeedOf = (
  copies: readonly FillCopy[]
): readonly Arr.NonEmptyReadonlyArray<FillCopy>[] =>
  groupInOrder(copies, ({ key, feed }) => Data.tuple(key, feed))
    .map(({ items }) => items)
    .filter((sameFill) => sameFill.length > 1)

/** Whether every copy of a fill is the same resource as the first. */
const copiesAreAlike = ([first, ...rest]: Arr.NonEmptyReadonlyArray<FillCopy>): boolean =>
  rest.every(({ fill }) => isSameResource(first.fill, fill))

/** A fill's DIN in each feed, where both feeds hold the fill and state one. */
interface DinInEachFeed {
  readonly statusFeedDin: string
  readonly historyFeedDin: string
}

/** The DIN each feed states for a fill both hold, where each states one. */
const dinInEachFeedOf = ({
  statusFeedCopy,
  historyFeedCopy,
}: FillInBothFeeds): Option.Option<DinInEachFeed> =>
  Option.all({ statusFeedDin: dinOf(statusFeedCopy), historyFeedDin: dinOf(historyFeedCopy) })

/** Answered from each response's resources, before the two feeds merge. */
const ofResponseResources: readonly SourceQuestion[] = [
  // `merge-resources.ts` keeps the status feed’s quantity, date and status and never compares.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/fills-agree-across-feeds',
      asks: 'Does each fill in both feeds have the same quantity and hand-over day in each, of those both state?',
      tells:
        'Where they differ, the history feed’s value is discarded unseen. A time of day near midnight can be a day off its date in UTC, so one within a day of the other feed’s date agrees with it.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'The pharmacy’s two lists disagree about some fills; the plan shows what the prescription page says.',
      },
    }),
    (responses) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        Arr.filterMap(fillsInBothFeedsOf(fillCopiesOf(responses)), feedsAgreeOn),
        identity
      )
  ),
  // `merge-resources.ts` keeps the later of two copies from one feed.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/fill-ids-name-one-fill',
      asks: 'Are the entries under each fill id, within one feed, all alike?',
      tells:
        'Where they differ, the later is kept: two fills that share an id, or one fill captured twice as it changed.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote:
          'Some fills are in these files more than once and differ; the plan shows the last of each.',
      },
    }),
    (responses) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        fillsHeldTwiceInOneFeedOf(fillCopiesOf(responses)),
        copiesAreAlike
      )
  ),
  // The status feed stamps the prescription’s DIN on its fill, and the merge keeps it over the
  // history feed’s; `medication-wire.ts` says a fill may be of another product.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/fills-of-another-product',
      asks: 'Does each fill in both feeds have the same DIN in each?',
      tells:
        'Where not, the history feed’s DIN, the product dispensed, is discarded for the status feed’s, the prescription’s: a generic recorded under the brand, or the reverse. A fill only the history feed holds keeps its own.',
    }),
    (responses) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        Arr.filterMap(fillsInBothFeedsOf(fillCopiesOf(responses)), dinInEachFeedOf),
        ({ statusFeedDin, historyFeedDin }) => statusFeedDin === historyFeedDin
      )
  ),
]

/** A prescription and the fills in the files that name it. */
interface PrescriptionWithFills {
  readonly prescription: Prescription
  readonly fills: readonly Fill[]
}

/** The source's resources, the source's merge applied: one record per key. */
const mergedResourcesOfResponses = (
  responses: readonly ShoppersResponse[]
): readonly FhirResourceWithoutId[] =>
  mergedResourcesOf(responses.flatMap(({ resources }) => resources))

/** Each prescription in `resources`, with the fills that name it. */
const prescriptionsWithFillsOf = (
  resources: readonly FhirResourceWithoutId[]
): readonly PrescriptionWithFills[] => {
  const fills = resources.filter(isMedicationDispense)
  return resources.filter(isMedicationRequest).map((prescription) => {
    const key = recordKeyOf(prescription)
    return {
      prescription,
      fills: fills.filter((fill) =>
        Option.exists(key, (prescriptionKey) =>
          Option.contains(prescriptionKeyOf(fill), prescriptionKey)
        )
      ),
    }
  })
}

/** The prescriptions of the source's resources, the merge applied, with their fills. */
const mergedPrescriptionsOf = (
  responses: readonly ShoppersResponse[]
): readonly PrescriptionWithFills[] =>
  prescriptionsWithFillsOf(mergedResourcesOfResponses(responses))

/** The days one fill of `prescription` lasts, as the source stated them. */
const supplyDaysOf = ({ dispenseRequest }: Prescription): Option.Option<number> =>
  Option.fromNullable(dispenseRequest?.expectedSupplyDuration?.value)

/** The hand-over instants of `fills`, earliest first. */
const handOversOf = (fills: readonly Fill[]): readonly DateTime.Utc[] =>
  Arr.sort(
    Arr.filterMap(fills, ({ whenHandedOver }) => Option.fromNullable(whenHandedOver)),
    DateTime.Order
  )

/**
 * The whole days between the latest two of `fills` that were completed;
 * `None` with fewer than two handed over.
 */
const daysBetweenLatestFillsOf = (fills: readonly Fill[]): Option.Option<number> => {
  const handOvers = handOversOf(fills.filter(({ status }) => status === 'completed'))
  return Option.map(
    Option.all([Arr.get(handOvers, handOvers.length - 2), Arr.last(handOvers)]),
    ([previous, latest]) => wholeDaysBetween(previous, latest)
  )
}

/** How far a supply may be from the days between two fills and still match them. */
const SUPPLY_TOLERANCE_DAYS = 7

/** The quantity of one fill of `prescription`, as the source stated it. */
const quantityPerFillOf = ({ dispenseRequest }: Prescription): Option.Option<number> =>
  Option.fromNullable(dispenseRequest?.quantity?.value)

/** A fill's quantity beside its prescription's quantity per fill. */
interface FillQuantity {
  readonly dispensed: number
  readonly perFill: number
}

/** Each fill's quantity beside its prescription's quantity per fill, where both are stated. */
const fillQuantitiesOf = ({
  prescription,
  fills,
}: PrescriptionWithFills): readonly FillQuantity[] =>
  pipe(
    quantityPerFillOf(prescription),
    Option.map((perFill) =>
      Arr.filterMap(fills, ({ quantity }) =>
        Option.map(Option.fromNullable(quantity?.value), (dispensed) => ({ dispensed, perFill }))
      )
    ),
    Option.getOrElse((): readonly FillQuantity[] => [])
  )

/** A DIN as Health Canada assigns them: eight digits. */
const DIN_SHAPE = /^\d{8}$/

/** The DINs the source's prescriptions and fills are coded with. */
const dinsOf = (resources: readonly FhirResourceWithoutId[]): readonly string[] =>
  Arr.filterMap(
    resources.filter(
      (resource): resource is Fill | Prescription =>
        isMedicationDispense(resource) || isMedicationRequest(resource)
    ),
    dinOf
  )

/** A prescription's date beside its earliest fill's. */
interface DateAndEarliestFill {
  readonly authoredOn: DateTime.Utc
  readonly earliestFill: DateTime.Utc
}

/** A prescription's date beside its earliest fill's, a cancelled one aside, where both are known. */
const dateAndEarliestFillOf = ({
  prescription,
  fills,
}: PrescriptionWithFills): Option.Option<DateAndEarliestFill> =>
  Option.all({
    authoredOn: Option.fromNullable(prescription.authoredOn),
    earliestFill: Arr.head(handOversOf(fills.filter(({ status }) => status !== 'cancelled'))),
  })

/** The key of the person a prescription is for. */
const subjectKeyOf = ({ subject }: Prescription): Option.Option<LogicalReference.Key> =>
  Option.map(LogicalReference.tryFromReference(subject), LogicalReference.key)

/** The prescription number a prescription carries. */
const numberOf = ({ identifier }: Prescription): Option.Option<string> =>
  Arr.findFirst(identifier, prescriptionNumberOf)

/** The number of the prescription a prescription names as the one before it. */
const previousNumberOf = ({ priorPrescription }: Prescription): Option.Option<string> =>
  Option.flatMap(Option.fromNullable(priorPrescription?.identifier), prescriptionNumberOf)

/** Whether `prescriptions` hold the previous prescription a prescription names, for the same person. */
const holdsPreviousOf =
  (prescriptions: readonly Prescription[]) =>
  (prescription: Prescription): boolean =>
    Option.exists(previousNumberOf(prescription), (previousNumber) =>
      prescriptions.some(
        (candidate) =>
          Option.contains(numberOf(candidate), previousNumber) &&
          Equal.equals(subjectKeyOf(candidate), subjectKeyOf(prescription))
      )
    )

/** Whether `responses`' prescriptions that name a previous one hold it. */
const previousPrescriptionsHeldIn = (
  responses: readonly ShoppersResponse[]
): DecodeDiagnosticQuestion.Answer => {
  const prescriptions = mergedResourcesOfResponses(responses).filter(isMedicationRequest)
  return DecodeDiagnosticQuestion.countYesOrNo(
    prescriptions.filter((prescription) => Option.isSome(previousNumberOf(prescription))),
    holdsPreviousOf(prescriptions)
  )
}

/** The word a supply's length is counted under. */
const supplyLengthWordOf = (supplyDays: number): string =>
  Match.value(supplyDays).pipe(
    Match.when(
      (days) => days <= 7,
      () => 'up to 7 days'
    ),
    Match.when(
      (days) => days <= 35,
      () => '8 to 35 days'
    ),
    Match.when(
      (days) => days <= 100,
      () => '36 to 100 days'
    ),
    Match.orElse(() => 'more than 100 days')
  )

/** Whether each prescription with `status` states a supply. */
const statesSupplyWhere =
  (status: Prescription['status']) =>
  (responses: readonly ShoppersResponse[]): DecodeDiagnosticQuestion.Answer =>
    DecodeDiagnosticQuestion.countYesOrNo(
      mergedResourcesOfResponses(responses)
        .filter(isMedicationRequest)
        .filter((prescription) => prescription.status === status),
      (prescription) => Option.isSome(supplyDaysOf(prescription))
    )

/** Answered from the source's resources, the merge applied. */
const ofResources: readonly SourceQuestion[] = [
  // `supplyDaysPerFillOf` takes the days from `lastFillDate` to `nextFillDate` as one fill’s supply.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/supply-matches-the-gap-between-fills',
      asks: 'Is the supply of each prescription with two past fills within a week of the days between them?',
      tells:
        'Where it is not, the person refilled late, or `nextFillDate` is a reminder or an earliest-refill date and the daily dose worked out from the supply is wrong. Late refills give some `no` on any account; `no` for most prescriptions is the second.',
    }),
    (responses) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        Arr.filterMap(mergedPrescriptionsOf(responses), ({ prescription, fills }) =>
          Option.all({
            supplyDays: supplyDaysOf(prescription),
            daysBetweenFills: daysBetweenLatestFillsOf(fills),
          })
        ),
        ({ supplyDays, daysBetweenFills }) =>
          Math.abs(supplyDays - daysBetweenFills) <= SUPPLY_TOLERANCE_DAYS
      )
  ),
  // `dispenseRequestWire` writes `refillQuantity` as the quantity of each fill.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/fill-quantity-matches-the-prescriptions',
      asks: 'Does each fill have its prescription’s quantity per fill?',
      tells:
        'A partial or trial fill gives some `no` on any account; `no` for most fills means `refillQuantity` is something else, such as the quantity remaining.',
    }),
    (responses) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        mergedPrescriptionsOf(responses).flatMap(fillQuantitiesOf),
        ({ dispensed, perFill }) => dispensed === perFill
      )
  ),
  // `medication-wire.ts` writes `din` under the Health Canada DIN system with no test of its shape.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/dins-are-eight-digits',
      asks: 'Is each DIN eight digits?',
      tells: 'Any other is a compound’s store code or another product number recorded as a DIN.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    (responses) =>
      DecodeDiagnosticQuestion.countYesOrNo(dinsOf(mergedResourcesOfResponses(responses)), (din) =>
        DIN_SHAPE.test(din)
      )
  ),
  // `prescription-response-kind.ts` writes `lastFillDate` as `authoredOn`.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/prescriptions-dated-by-their-first-fill',
      asks: 'Is each prescription with a fill in the files dated on or before its earliest fill?',
      tells:
        'How many prescriptions start too late in the record because the source dates a refilled prescription by its latest fill.',
    }),
    (responses) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        Arr.filterMap(mergedPrescriptionsOf(responses), dateAndEarliestFillOf),
        ({ authoredOn, earliestFill }) => dayInUtcOf(authoredOn) <= dayInUtcOf(earliestFill)
      )
  ),
  // `requestStatus` writes `stopped` for a prescription flagged `expired` or `archived`.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/ended-prescriptions-state-a-supply',
      asks: 'Does each ended prescription say how long a fill lasts?',
      tells:
        'If none does, a finished prescription has no dose history to work out, in real files as in the samples.',
    }),
    statesSupplyWhere('stopped')
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/current-prescriptions-state-a-supply',
      asks: 'Does each current prescription say how long a fill lasts?',
      tells: 'The same for current prescriptions, to compare.',
    }),
    statesSupplyWhere('active')
  ),
  // `priorPrescription` names the previous prescription by its number alone.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/previous-prescription-is-in-the-files',
      asks: 'Does each prescription that names a previous prescription name one that is in the files?',
      tells: 'Whether a prescription could be linked to the one before it.',
    }),
    previousPrescriptionsHeldIn
  ),
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'shoppers/supply-lengths',
      asks: 'How long do fills last: up to 7 days, 8 to 35, 36 to 100, or more?',
      tells: 'Whether the supply worked out from the two dates is a believable one.',
    }),
    (responses) =>
      DecodeDiagnosticQuestion.countByWord(
        Arr.filterMap(
          mergedResourcesOfResponses(responses).filter(isMedicationRequest),
          supplyDaysOf
        ),
        supplyLengthWordOf
      )
  ),
]

/** Every question the source asks of its resources: each response's first, then the merged ones. */
const shoppersSourceQuestions: readonly SourceQuestion[] = [...ofResponseResources, ...ofResources]

export { shoppersSourceQuestions }
