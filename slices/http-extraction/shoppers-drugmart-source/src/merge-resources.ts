import type {
  CodeableConcept,
  IdentifierAndReference,
  WithoutId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithoutId,
  identifiersOf,
  LogicalReference,
  type MedicationDispense,
} from '@wildflowerhealthio/fhir-r4/resources'
import type { SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Either, Option, pipe } from 'effect'

/**
 * The Shoppers source's `mergeResources`: one dispense seen in both the
 * prescription-status feed and the prescription-history feed, as one
 * `MedicationDispense`.
 *
 * @packageDocumentation
 */

type Reference = IdentifierAndReference.ReferenceType
type Concept = typeof CodeableConcept.Schema.Type

/**
 * Whether `dispense` is the history feed's: it names no `subject`.
 *
 * @remarks
 * The two feeds' dispenses are told apart by this because it is the difference the
 * merge is about: the history feed knows only the account, so its dispense names
 * no one, and the status feed knows the person, whom it names by the logical
 * reference to their `patientId` key. Reading it off the resource, rather
 * than asking which kind emitted it, keeps the merge a function of the two
 * resources alone, with the same answer in either arrival order.
 */
const isFromHistoryFeed = (dispense: MedicationDispense.Type): boolean => dispense.subject === null

/**
 * The status feed's store link, labelled with the history feed's store name
 * when both name the same store. The status feed knows the store only by
 * number; the history feed names it.
 */
const locationOf = (
  statusLocation: Reference | null,
  historyLocation: Reference | null
): Reference | null => {
  if (statusLocation === null) return historyLocation
  if (historyLocation === null || historyLocation.reference !== statusLocation.reference) {
    return statusLocation
  }
  return { ...statusLocation, display: historyLocation.display ?? statusLocation.display }
}

const hasCoding = (concept: Concept | null): boolean =>
  concept !== null && concept.coding.length > 0

/** The status feed's medication, unless only the history feed's dispense carries a DIN coding. */
const medicationOf = (
  statusMedication: Concept | null,
  historyMedication: Concept | null
): Concept | null =>
  !hasCoding(statusMedication) && hasCoding(historyMedication)
    ? historyMedication
    : statusMedication

/**
 * One dispense from the two feeds' dispenses: the status feed's, which names the person
 * (`subject`), states the dispense's own `status`, and links the request and
 * store (`authorizingPrescription`, `location.reference`), with what only the
 * history feed's dispense has: the store's name and, when the status feed's dispense has none, the
 * DIN coding, the quantity and the hand-over date.
 */
const mergeDispenses = <TDispense extends MedicationDispense.Type>(
  statusFeedDispense: TDispense,
  historyFeedDispense: MedicationDispense.Type
): TDispense => ({
  ...statusFeedDispense,
  location: locationOf(statusFeedDispense.location, historyFeedDispense.location),
  medicationCodeableConcept: medicationOf(
    statusFeedDispense.medicationCodeableConcept,
    historyFeedDispense.medicationCodeableConcept
  ),
  quantity: statusFeedDispense.quantity ?? historyFeedDispense.quantity,
  whenHandedOver: statusFeedDispense.whenHandedOver ?? historyFeedDispense.whenHandedOver,
})

/** Whether `resource` is a `MedicationDispense`, keeping whatever else its type says of it. */
const isDispense = (
  resource: FhirResourceWithoutId
): resource is WithoutId<MedicationDispense.Type> => resource.resourceType === 'MedicationDispense'

/**
 * Two Shoppers resources under one key, as the one to keep. One dispense
 * from each feed merges through {@link mergeDispenses}, in
 * either order. Anything else keeps the later resource, as the store would: two
 * dispenses from one feed, and every other resource type.
 */
const mergeShoppersResources: SourceDescriptor.ResourceMerge<FhirResourceWithoutId> = (
  earlier,
  later
) => {
  if (!isDispense(earlier) || !isDispense(later)) {
    return later
  }
  const earlierIsFromHistoryFeed = isFromHistoryFeed(earlier)
  if (earlierIsFromHistoryFeed === isFromHistoryFeed(later)) return later
  return earlierIsFromHistoryFeed ? mergeDispenses(later, earlier) : mergeDispenses(earlier, later)
}

/**
 * The key under which two Shoppers records are copies of one, and merge: the
 * logical reference the record names itself by, its first identifier, which
 * each kind writes as the portal's own id (`ShoppersIdentifierSystem`).
 * `None` for a record whose first identifier is not qualified.
 */
const recordKeyOf = (resource: FhirResourceWithoutId): Option.Option<LogicalReference.Key> =>
  pipe(
    Arr.head(identifiersOf(resource)),
    Option.flatMap((identifier) =>
      LogicalReference.tryFromIdentifier(resource.resourceType, identifier)
    ),
    Option.map(LogicalReference.key)
  )

/** A keyed record, beside the key its copies share. */
interface KeyedRecord {
  readonly key: LogicalReference.Key
  readonly resource: FhirResourceWithoutId
}

/** `resource` beside its key, or, keyless, itself. */
const keyedOrKeyless = (
  resource: FhirResourceWithoutId
): Either.Either<KeyedRecord, FhirResourceWithoutId> =>
  Either.map(
    Either.fromOption(recordKeyOf(resource), () => resource),
    (key) => ({ key, resource })
  )

/**
 * `resources` with each key's copies made one by
 * {@link mergeShoppersResources}, in arrival order, as an import that holds
 * them all does: each keyed record where its key first appears, then each
 * keyless record, which merges with nothing.
 */
const mergedResourcesOf = (
  resources: readonly FhirResourceWithoutId[]
): readonly FhirResourceWithoutId[] => {
  const [keyless, keyed] = Arr.partitionMap(resources, keyedOrKeyless)
  return [
    ...groupInOrder(keyed, ({ key }) => key).map(({ items: [first, ...later] }) =>
      Arr.reduce(
        later.map(({ resource }) => resource),
        first.resource,
        mergeShoppersResources
      )
    ),
    ...keyless,
  ]
}

export { isFromHistoryFeed, mergedResourcesOf, mergeShoppersResources, recordKeyOf }
