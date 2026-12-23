import { flow, Option, pipe, Schema, String as Str, Struct } from 'effect'

import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { Extension } from '@wildflowerhealthio/fhir-r4/data-types'
import type { MedicationDispense, MedicationRequest } from '@wildflowerhealthio/fhir-r4/resources'
import { Lift } from '@wildflowerhealthio/kitchen-sink'

import { CarebookExtension, REXALL_SYSTEM_SOURCE } from '../carebook.ts'
import { DecodedReference, decodeReference } from './decoded-r4.ts'
import { atUrl, promoteExtension } from './extension-lift.ts'

/**
 * Where the dispensing pharmacy is: `medication-processor` → the request's
 * `dispenseRequest.performer` or the dispense's `location`, and the
 * `external-system-source` + `external-store-id` pair → the public Rexall
 * store-locator page, on that same reference's `reference`, and the store's
 * name, `Rexall (store <number>)`, on the `display` of every reference to the
 * pharmacy location that has none: the processor's, and the
 * `medicationrecord-processor` duplicate that stays an extension.
 *
 * @remarks
 * The store number lands on `Reference.reference`, never
 * `Reference.identifier`, which already holds carebook's own pharmacy id — see
 * AGENTS.md under "Extension Promotion".
 */

/** `…/medication-processor`: carebook's reference to the dispensing pharmacy location. */
const PharmacyLocationReference = Schema.pluck(
  Schema.Struct({ valueReference: DecodedReference }),
  'valueReference'
)

/**
 * `common/…/external-system-source`, only when it names Rexall. Any other
 * source is not a Rexall store and decodes to nothing.
 */
const RexallSystemSource = Schema.pluck(
  Schema.Struct({ valueString: Schema.Literal(REXALL_SYSTEM_SOURCE) }),
  'valueString'
)

/** `…/external-store-id`: a Rexall store number, trimmed, never blank. */
const ExternalStoreId = Schema.pluck(
  Schema.Struct({ valueString: Schema.compose(Schema.Trim, Schema.NonEmptyTrimmedString) }),
  'valueString'
)

/**
 * The Rexall store number the `external-system-source` + `external-store-id`
 * pair spells: a Rexall source **and** a store number, consumed together.
 *
 * @param externalStoreIdUrl - The resource's own `external-store-id` url
 * (request and dispense each have one)
 * @remarks
 * Either extension alone is not a store link — a store number from another
 * chain's system would point at the wrong page — so a lone one reads nothing
 * and stays where it is.
 */
const liftRexallStoreId = (externalStoreIdUrl: string): Lift.Lift<string, Extension.Type> =>
  pipe(
    atUrl(CarebookExtension.ExternalSystemSource, RexallSystemSource),
    Lift.zipRight(atUrl(externalStoreIdUrl, ExternalStoreId))
  )

/**
 * Where Rexall's public store-locator pages live. A customer-facing web page,
 * not a FHIR endpoint: the reference is a literal link a person can open.
 */
const REXALL_STORE_LOCATOR_BASE = 'https://www.rexall.ca/storelocator/store/'

/** Whether `pharmacyLocationReference` links to a Rexall store's store-locator page, as the store pair is promoted. */
const linksToRexallStore = (
  pharmacyLocationReference: IdentifierAndReference.ReferenceType | null
): boolean => pharmacyLocationReference?.reference?.startsWith(REXALL_STORE_LOCATOR_BASE) ?? false

/** The name every reference to the pharmacy location of the store `rexallStoreId` numbers shows. */
const storeNameOf = (rexallStoreId: string): string => `Rexall (store ${rexallStoreId})`

/**
 * The pharmacy location reference named after the store
 * ({@link storeNameOf}), unless the source already gave it a `display`.
 */
const withStoreName = (
  pharmacyLocationReference: IdentifierAndReference.ReferenceType,
  rexallStoreId: string
): IdentifierAndReference.ReferenceType => ({
  ...pharmacyLocationReference,
  display: pipe(
    Option.fromNullable(pharmacyLocationReference.display),
    Option.filter(Str.isNonEmpty),
    Option.getOrElse(() => storeNameOf(rexallStoreId))
  ),
})

/**
 * The pharmacy location reference pointed at the store's public store-locator
 * page and named after the store ({@link withStoreName}), keeping every other
 * field of it — in particular the `identifier` carrying carebook's own
 * pharmacy id, which the store number must not displace.
 */
const withStoreLink = (
  pharmacyLocationReference: IdentifierAndReference.ReferenceType | null,
  rexallStoreId: string
): IdentifierAndReference.ReferenceType => ({
  ...withStoreName(
    pharmacyLocationReference ?? IdentifierAndReference.emptyReference,
    rexallStoreId
  ),
  reference: `${REXALL_STORE_LOCATOR_BASE}${encodeURIComponent(rexallStoreId)}`,
})

/**
 * `extension` with its reference named after the store
 * ({@link withStoreName}) when it is one of `pharmacyLocationUrls`, the
 * extensions that reference the dispensing pharmacy location; any other
 * extension as it is.
 */
const withPharmacyLocationNamed =
  (pharmacyLocationUrls: readonly string[], rexallStoreId: string) =>
  (extension: Extension.Type): Extension.Type =>
    pipe(
      Option.liftPredicate(extension, ({ url }) => pharmacyLocationUrls.includes(url)),
      Option.flatMap(({ valueReference }) => decodeReference(valueReference)),
      Option.map((pharmacyLocationReference): Extension.Type => ({
        ...extension,
        valueReference: withStoreName(pharmacyLocationReference, rexallStoreId),
      })),
      Option.getOrElse(() => extension)
    )

/**
 * The resource with each of its extensions that reference its dispensing
 * pharmacy location (`pharmacyLocationUrls`) named after the store its store
 * pair numbers, read without consuming the pair; the resource as it is when
 * it has no store pair, since then the store's name is not known.
 *
 * @param externalStoreIdUrl - The resource's own `external-store-id` url
 */
const namePharmacyLocationReferences =
  (externalStoreIdUrl: string, pharmacyLocationUrls: readonly string[]) =>
  <R extends { readonly extension: readonly Extension.Type[] }>(resource: R): R =>
    pipe(
      liftRexallStoreId(externalStoreIdUrl)(resource.extension),
      Option.map(({ value: rexallStoreId }) => ({
        ...resource,
        extension: resource.extension.map(
          withPharmacyLocationNamed(pharmacyLocationUrls, rexallStoreId)
        ),
      })),
      Option.getOrElse(() => resource)
    )

// ---------------------------------------------------------------------------
// MedicationRequest
// ---------------------------------------------------------------------------

/**
 * Edit the request's `dispenseRequest.performer` — or `None` when the request
 * has no `dispenseRequest`. It is optional in the dialect, and a value with
 * nowhere to land must keep its extension (dropping it would destroy the
 * dispensing pharmacy, or the store number, outright).
 */
const withDispensePerformer = (
  request: MedicationRequest.Type,
  performerFrom: (
    currentPerformer: IdentifierAndReference.ReferenceType | null
  ) => IdentifierAndReference.ReferenceType
): Option.Option<MedicationRequest.Type> =>
  pipe(
    Option.fromNullable(request.dispenseRequest),
    Option.map((dispenseRequest) => ({
      ...request,
      dispenseRequest: Struct.evolve(dispenseRequest, { performer: performerFrom }),
    }))
  )

/** `medication-processor` → `dispenseRequest.performer`. */
const liftRequestMedicationProcessor = promoteExtension(
  atUrl(CarebookExtension.RequestMedicationProcessor, PharmacyLocationReference),
  (request: MedicationRequest.Type, pharmacyLocationReference) =>
    withDispensePerformer(request, () => pharmacyLocationReference)
)

/**
 * The store pair → `dispenseRequest.performer.reference`, creating the
 * performer when no `medication-processor` supplied one (the capture's
 * `mr-0002`).
 */
const liftRequestStoreLink = promoteExtension(
  liftRexallStoreId(CarebookExtension.RequestExternalStoreId),
  (request: MedicationRequest.Type, rexallStoreId) =>
    withDispensePerformer(request, (pharmacyLocationReference) =>
      withStoreLink(pharmacyLocationReference, rexallStoreId)
    )
)

/** `medication-processor` and `medicationrecord-processor` named after the store. */
const nameRequestPharmacyLocationReferences: (
  request: MedicationRequest.Type
) => MedicationRequest.Type = namePharmacyLocationReferences(
  CarebookExtension.RequestExternalStoreId,
  [CarebookExtension.RequestMedicationProcessor, CarebookExtension.RequestMedicationRecordProcessor]
)

/**
 * Where the request was dispensed: every reference to the pharmacy location
 * named after the store, then the processor's reference, then the store page
 * on it.
 *
 * @remarks
 * The order is the rule. The references are named first, while the store pair
 * that numbers the store is still there to read; the store link consumes it.
 * The processor lands before the link so that its reference — carrying
 * carebook's pharmacy `identifier` — is already in place for the store link
 * to keep; the other way round, the processor would overwrite the link.
 */
const promoteRequestPharmacy = flow(
  nameRequestPharmacyLocationReferences,
  liftRequestMedicationProcessor,
  liftRequestStoreLink
)

// ---------------------------------------------------------------------------
// MedicationDispense
// ---------------------------------------------------------------------------

/**
 * `medication-processor` → `location`, which a dispense always has room for.
 *
 * @remarks
 * `location` rather than `performer` because the reference denotes a
 * `Location`: the request path is `…/pharmacy/Location` and the extension's id
 * is that query's `_id`.
 */
const liftDispenseMedicationProcessor = promoteExtension(
  atUrl(CarebookExtension.DispenseMedicationProcessor, PharmacyLocationReference),
  (dispense: MedicationDispense.Type, pharmacyLocationReference) =>
    Option.some({ ...dispense, location: pharmacyLocationReference })
)

/** The store pair → `location.reference`, mirroring the request's `performer`. */
const liftDispenseStoreLink = promoteExtension(
  liftRexallStoreId(CarebookExtension.DispenseExternalStoreId),
  (dispense: MedicationDispense.Type, rexallStoreId) =>
    Option.some(
      Struct.evolve(dispense, {
        location: (pharmacyLocationReference) =>
          withStoreLink(pharmacyLocationReference, rexallStoreId),
      })
    )
)

/** `medication-processor` and `medicationrecord-processor` named after the store. */
const nameDispensePharmacyLocationReferences: (
  dispense: MedicationDispense.Type
) => MedicationDispense.Type = namePharmacyLocationReferences(
  CarebookExtension.DispenseExternalStoreId,
  [
    CarebookExtension.DispenseMedicationProcessor,
    CarebookExtension.DispenseMedicationRecordProcessor,
  ]
)

/**
 * Where the dispense happened: every reference to the pharmacy location named
 * after the store, then the processor's reference, then the store page on it
 * — in that order, for the reasons {@link promoteRequestPharmacy} gives.
 */
const promoteDispensePharmacy = flow(
  nameDispensePharmacyLocationReferences,
  liftDispenseMedicationProcessor,
  liftDispenseStoreLink
)

export { linksToRexallStore, promoteDispensePharmacy, promoteRequestPharmacy }
