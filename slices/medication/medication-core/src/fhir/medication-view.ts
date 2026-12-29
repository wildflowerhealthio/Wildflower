import { FhirDateTime } from '@wildflowerhealthio/fhir-r4/data-types'
import { DateTime, Option, pipe } from 'effect'

import type { Medication } from '../medication.ts'
import { descriptionOf } from './description.ts'
import { dinOf } from './din.ts'
import { nextFillDateOf, repeatsAllowedOf, repeatsAvailableOf } from './dispense-request.ts'
import { displayNameOf } from './display-name.ts'
import { noteOf, requesterOf } from './free-text.ts'
import type { MedicationRequestWithId } from './medication-request-with-id.ts'
import { storeLinkOf, type StoreLink } from './store-link.ts'

/**
 * Map a decoded FHIR `MedicationRequest` onto this package's
 * {@link Medication} value the matchers consume. The medication's `id` is the
 * request's server `id`, so it stays the same key however a page is ordered.
 * An `authoredOn` written as a date alone is the first instant of its day,
 * month or year in `timeZone`.
 */
const medicationRequestToMedication = (
  timeZone: DateTime.TimeZone,
  request: MedicationRequestWithId
): Medication => ({
  id: request.id,
  displayName: displayNameOf(request),
  status: request.status,
  authoredOn: pipe(
    Option.fromNullable(request.authoredOn),
    Option.map((authoredOn) => DateTime.formatIso(FhirDateTime.startIn(timeZone, authoredOn))),
    Option.getOrUndefined
  ),
})

/**
 * The display-oriented view of a `MedicationRequest`: the core {@link Medication}
 * (used for sponsorship and interaction matching) plus the extra fields the
 * medication card renders, each read by the accessor of the same name. Any
 * field the resource does not carry is `null`.
 */
interface MedicationView {
  readonly medication: Medication
  /** Drug Identification Number — see {@link dinOf}. */
  readonly din: string | null
  /** Human-readable description or sig — see {@link descriptionOf}. */
  readonly description: string | null
  /** Prescriber display name (`requester.display`). */
  readonly requester: string | null
  /** Newline-joined `note.text` values. */
  readonly note: string | null
  /** `dispenseRequest.numberOfRepeatsAllowed`. */
  readonly repeatsAllowed: number | null
  /** Remaining repeats — see {@link repeatsAvailableOf}. */
  readonly repeatsAvailable: number | null
  /** Estimated next-fill date (ISO) — see {@link nextFillDateOf}. */
  readonly nextFillDate: string | null
  /** The dispensing store's web page — see {@link storeLinkOf}. */
  readonly storeLink: StoreLink | null
}

/**
 * Whether a medication still has a refill to pick up: repeats are allowed and at
 * least one remains. With a refill left the supply-runout date is the next fill;
 * with none, that date is simply when the supply is exhausted.
 */
const hasRefill = (view: MedicationView): boolean =>
  view.repeatsAllowed !== null && view.repeatsAllowed > 0 && (view.repeatsAvailable ?? 0) > 0

/** Build the rich {@link MedicationView} for one request, its dates alone read in `timeZone`. */
const medicationRequestToMedicationView = (
  timeZone: DateTime.TimeZone,
  request: MedicationRequestWithId
): MedicationView => ({
  medication: medicationRequestToMedication(timeZone, request),
  din: dinOf(request),
  description: descriptionOf(request),
  requester: requesterOf(request),
  note: noteOf(request),
  repeatsAllowed: repeatsAllowedOf(request),
  repeatsAvailable: repeatsAvailableOf(request),
  nextFillDate: nextFillDateOf(timeZone, request),
  storeLink: storeLinkOf(request),
})

/** Map a bundle's worth of requests to {@link Medication}s, in order, their dates alone read in `timeZone`. */
const medicationRequestsToMedications = (
  timeZone: DateTime.TimeZone,
  requests: readonly MedicationRequestWithId[]
): readonly Medication[] =>
  requests.map((request) => medicationRequestToMedication(timeZone, request))

/**
 * Map a bundle's worth of requests to rich {@link MedicationView}s, in order,
 * their dates alone read in `timeZone`, the viewer's.
 */
const medicationRequestsToMedicationViews = (
  timeZone: DateTime.TimeZone,
  requests: readonly MedicationRequestWithId[]
): readonly MedicationView[] =>
  requests.map((request) => medicationRequestToMedicationView(timeZone, request))

export {
  hasRefill,
  medicationRequestToMedication,
  medicationRequestsToMedications,
  medicationRequestToMedicationView,
  medicationRequestsToMedicationViews,
  type MedicationView,
}
