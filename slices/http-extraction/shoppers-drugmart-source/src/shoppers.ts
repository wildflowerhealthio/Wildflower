/**
 * Constants for the Shoppers Drug Mart "mypharmacy" portal
 * (`mypharmacy.shoppersdrugmart.ca`): the FHIR identifier and coding systems
 * this source stamps onto the resources it synthesizes from the portal's
 * bespoke (non-FHIR) `customers` / `prescription-status` / `prescription-history`
 * JSON.
 *
 * Grouped here so the entity modules reference one catalogue rather than
 * sprinkling opaque URLs through the code, and so a future correction is a
 * one-line change.
 *
 * @remarks
 * These system URIs are best-guess namespaces under the portal host, *not*
 * captured from a canonical registry. `PatientId`, `PrescriptionId` and
 * `DispenseId` are the namespaces of the portal's own ids for the three types
 * this source writes, so they are what its records are keyed in
 * (`identifier[0]`): **persisted wire format**, the hash domain of every id
 * a Shoppers import stores under. In particular:
 *
 * - `PatientId` names a person the account manages (a
 *   `patients[].id` of the customers response, the id a prescription's `patientId` references).
 *   No Patient stands for the account itself, and no record names it.
 * - There is deliberately **no** Shoppers DIN system: the portal does not
 *   namespace DINs, so a DIN is coded under `fhir-r4`'s canonical
 *   `CanadianCodingSystem.Din` only.
 * - There is deliberately **no** system for a prescription's number
 *   ({@link prescriptionNumberIdentifier}).
 */

import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { Option } from 'effect'

/** Base URL every Shoppers identifier/coding system is built from. */
const SYSTEM_BASE = 'https://mypharmacy.shoppersdrugmart.ca/fhir'

/**
 * Shoppers identifier systems for the ids the portal JSON carries.
 *
 * @remarks
 * **Persisted wire format.** `PatientId`, `PrescriptionId` and `DispenseId`
 * are the systems the kinds key a person, prescription and dispense in
 * (`identifier[0]`), and so the hash domain of every id a Shoppers import
 * stores under; changing one orphans everything already imported.
 */
const ShoppersIdentifierSystem = {
  /**
   * A managed person's `patientId` (a `patients[].id` of the customers response, the id a
   * prescription's `patientId` references). A person, not the account — see
   * the module remarks.
   */
  PatientId: `${SYSTEM_BASE}/identifier/patient-id`,
  /**
   * A prescription's own id: the prescription-status payload's `id` (the
   * `<uuid>` of its XHR path), which a history fill names as its
   * `prescriptionId`.
   */
  PrescriptionId: `${SYSTEM_BASE}/identifier/prescription-id`,
  /** A dispense's `dispenseId`. */
  DispenseId: `${SYSTEM_BASE}/identifier/dispense-id`,
  /**
   * A prescriber the portal knows only by `prescriberName`: the name, trimmed
   * and its whitespace collapsed (`fhir-r4`'s `Practitioner.nameIdentifier`).
   */
  PractitionerName: `${SYSTEM_BASE}/identifier/practitioner-name`,
} as const

/** The label a prescription number's identifier carries in place of a `system`. */
const PRESCRIPTION_NUMBER_LABEL = 'Prescription number'

/**
 * A prescription's human-facing number as an `Identifier` wire: labelled for
 * a reader, with no `system`.
 *
 * @remarks
 * Two people's prescriptions can carry one number: the portal does not say
 * what a number is unique within, so there is no `system` to give it. An
 * identifier with no `system` is never matched on
 * (`IdentifierAndReference.isQualifiedIdentifier`).
 */
const prescriptionNumberIdentifier = (
  prescriptionNumber: number
): typeof IdentifierAndReference.IdentifierSchema.Encoded => ({
  type: { text: PRESCRIPTION_NUMBER_LABEL },
  value: String(prescriptionNumber),
})

/** The prescription number `identifier` holds, if it is one ({@link prescriptionNumberIdentifier}). */
const prescriptionNumberOf = (
  identifier: IdentifierAndReference.IdentifierType
): Option.Option<string> =>
  identifier.system === null && identifier.type?.text === PRESCRIPTION_NUMBER_LABEL
    ? Option.fromNullable(identifier.value)
    : Option.none()

/**
 * The prescription-status `type` words the portal is known to send: what its
 * dashboard offers next for a prescription. Nothing maps them; the set is
 * open, and a decode diagnostic answer shows only these.
 */
const PRESCRIPTION_STATUS_TYPES: readonly string[] = [
  'READY_FOR_REFILL',
  'READY_FOR_REFILL_NO_DISPENSE',
  'READY_FOR_RENEW',
  'UNABLE_TO_RENEW_ONLINE',
]

/**
 * Coding system for the portal's machine-readable prescription-status `type`
 * enum ({@link PRESCRIPTION_STATUS_TYPES}, …), stamped onto the synthesized
 * `MedicationRequest.statusReason.coding`. The set is **open** — new codes may
 * appear — so the schema decodes it as a free string rather than a literal
 * union, and this system just namespaces whatever code the portal sends so the
 * coding stays self-describing.
 */
const PRESCRIPTION_STATUS_TYPE_SYSTEM = `${SYSTEM_BASE}/CodeSystem/prescription-status-type`

/**
 * Where Shoppers Drug Mart's public store-locator pages live — a
 * customer-facing web page, not a portal-namespaced FHIR system, so it is not
 * under {@link SYSTEM_BASE}.
 */
const STORE_LOCATOR_BASE = 'https://www.shoppersdrugmart.ca/store-locator/store/'

/**
 * The public store-locator page for a prescription's `storeId`, stamped onto
 * `MedicationRequest.dispenseRequest.performer.reference` and
 * `MedicationDispense.location.reference`, with the store number URL-encoded
 * so it cannot escape the store path.
 */
const shoppersStoreLocatorUrl = (storeId: string | number): string =>
  `${STORE_LOCATOR_BASE}${encodeURIComponent(String(storeId))}`

/**
 * The store's name for the `display` beside its store-locator link, when the
 * portal gives none of its own.
 */
const shoppersStoreDisplay = (storeId: string | number): string =>
  `Shoppers Drug Mart (store ${storeId})`

export {
  ShoppersIdentifierSystem,
  PRESCRIPTION_STATUS_TYPE_SYSTEM,
  PRESCRIPTION_STATUS_TYPES,
  SYSTEM_BASE,
  prescriptionNumberIdentifier,
  prescriptionNumberOf,
  shoppersStoreDisplay,
  shoppersStoreLocatorUrl,
}
