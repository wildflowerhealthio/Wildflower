import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type MedicationDispense,
  type FhirResourceWithoutId,
  identifiersOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { makeHttpResponse } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import { Array as Arr, DateTime, Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  isFromHistoryFeed,
  mergedResourcesOf,
  mergeShoppersResources,
  recordKeyOf,
} from './merge-resources.ts'
import { customerUrlOf, prescriptionHistoryUrlOf, prescriptionStatusUrlOf } from './portal-url.ts'
import { ShoppersIdentifierSystem, shoppersStoreLocatorUrl } from './shoppers.ts'
import { shoppersDrugMartSource } from './source.ts'

/**
 * The merge over what the source's kinds really emit, as the HAR importer
 * holds them when it merges: one account managing one person, whose one fill is in both
 * prescription feeds.
 */

const ACCOUNT_ID = 'a7353645-83bf-4371-8b87-486b3d5b9802'
const PERSON_ID = 'c0ffee00-0000-4000-8000-000000000001'
const PRESCRIPTION_ID = 'rx-uuid-1'
const DISPENSE_ID = 'disp-1'
const STORE_ID = 9000
const STORE_NAME = 'SDM Pharmacy #9000'

const decodeReference = Schema.decodeUnknownSync(IdentifierAndReference.ReferenceSchema)

/** The identifier `resource` lists first, which is what keys it. */
const firstIdentifierOf = (
  resource: FhirResourceWithoutId
): Option.Option<IdentifierAndReference.IdentifierType> => Arr.head(identifiersOf(resource))

/** What the source's kinds make of `payload` served at `url`. */
const extract = (url: string, payload: unknown): readonly FhirResourceWithoutId[] => {
  const kind = shoppersDrugMartSource.responseKinds.find((candidate) =>
    Option.isSome(candidate.tryRecognize(url, Option.some('GET')))
  )
  if (kind === undefined) throw new Error(`no Shoppers kind claims ${url}`)
  return Effect.runSync(kind.parse(makeHttpResponse({ url, body: JSON.stringify(payload) })))
}

/** A dispense the source's kinds made, detached. */
type DetachedDispense = MedicationDispense.Type & { readonly id: null }

/** Whether `resource` is a dispense, keeping whatever else its type says of it. */
const isDispense = <TResource extends FhirResourceWithoutId>(
  resource: TResource
): resource is TResource & MedicationDispense.Type => resource.resourceType === 'MedicationDispense'

const dispensesOf = <TResource extends FhirResourceWithoutId>(
  resources: readonly TResource[]
): readonly (TResource & MedicationDispense.Type)[] => resources.filter(isDispense)

/** The one dispense `resources` holds. */
const onlyDispenseOf = <TResource extends FhirResourceWithoutId>(
  resources: readonly TResource[]
): TResource & MedicationDispense.Type => {
  const [dispense, ...rest] = dispensesOf(resources)
  if (dispense === undefined || rest.length > 0) throw new Error('expected exactly one dispense')
  return dispense
}

const CUSTOMERS_PAYLOAD = { customer: { patients: [{ id: PERSON_ID, firstName: 'Ada' }] } }

const customers = (): readonly FhirResourceWithoutId[] =>
  extract(customerUrlOf(ACCOUNT_ID), CUSTOMERS_PAYLOAD)

/** The status feed's payload; `din` is the prescription's, when it states one. */
const statusPayload = (din?: string): unknown => ({
  id: PRESCRIPTION_ID,
  patientId: PERSON_ID,
  prescriptionNumber: 9534360,
  brandName: 'Amoxil',
  storeId: STORE_ID,
  ...(din === undefined ? {} : { din }),
  dispenses: [{ dispenseId: DISPENSE_ID, status: 'IN_PROGRESS', quantityDispensed: 30 }],
})

/** The status feed's dispense for the fill, detached. */
const statusFeedDispense = (din?: string): DetachedDispense =>
  onlyDispenseOf(extract(prescriptionStatusUrlOf(PRESCRIPTION_ID), statusPayload(din)))

const HISTORY_PAYLOAD = {
  dispenses: [
    {
      prescriptionId: PRESCRIPTION_ID,
      dispenseId: DISPENSE_ID,
      prescriptionNumber: 9534360,
      brandName: 'Apo-Amoxi',
      din: '80717730',
      quantityDispensed: 30,
      store: { id: STORE_ID, storeName: STORE_NAME },
    },
  ],
}

/** The history feed's dispense for the same fill, detached. */
const historyFeedDispense = (): DetachedDispense =>
  onlyDispenseOf(extract(prescriptionHistoryUrlOf(ACCOUNT_ID), HISTORY_PAYLOAD))

/** `system` and `value` as the qualified identifier a detached record or reference carries. */
const identifierIn = (system: string, value: string): IdentifierAndReference.IdentifierType =>
  Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)({ system, value })

describe('shoppersDrugMartSource', () => {
  it('should merge with mergeShoppersResources', () => {
    expect(shoppersDrugMartSource.mergeResources).toBe(mergeShoppersResources)
  })

  it("should key each record by the portal's own id for it, in the portal's system for its type", () => {
    const [person] = customers()
    const request = extract(prescriptionStatusUrlOf(PRESCRIPTION_ID), statusPayload()).find(
      (resource) => resource.resourceType === 'MedicationRequest'
    )

    expect(Option.flatMap(Option.fromNullable(person), firstIdentifierOf)).toStrictEqual(
      Option.some(
        IdentifierAndReference.makeIdentifier(
          new URL(ShoppersIdentifierSystem.PatientId),
          PERSON_ID
        )
      )
    )
    expect(Option.flatMap(Option.fromNullable(request), firstIdentifierOf)).toStrictEqual(
      Option.some(
        IdentifierAndReference.makeIdentifier(
          new URL(ShoppersIdentifierSystem.PrescriptionId),
          PRESCRIPTION_ID
        )
      )
    )
    expect(firstIdentifierOf(statusFeedDispense())).toStrictEqual(
      Option.some(
        IdentifierAndReference.makeIdentifier(
          new URL(ShoppersIdentifierSystem.DispenseId),
          DISPENSE_ID
        )
      )
    )
  })

  // One wording per fact: the family says what a Shoppers id is, so the key is
  // written once and the prescription keeps its number beside it.
  it('should carry each key once, the prescription its number behind it, in no system', () => {
    const [person] = customers()
    const request = extract(prescriptionStatusUrlOf(PRESCRIPTION_ID), statusPayload()).find(
      (resource) => resource.resourceType === 'MedicationRequest'
    )

    expect(person?.resourceType === 'Patient' ? person.identifier : null).toStrictEqual([
      identifierIn(ShoppersIdentifierSystem.PatientId, PERSON_ID),
    ])
    expect(request?.resourceType === 'MedicationRequest' ? request.identifier : null).toStrictEqual(
      [
        identifierIn(ShoppersIdentifierSystem.PrescriptionId, PRESCRIPTION_ID),
        Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)({
          type: { text: 'Prescription number' },
          value: '9534360',
        }),
      ]
    )
    expect(historyFeedDispense().identifier).toStrictEqual([
      identifierIn(ShoppersIdentifierSystem.DispenseId, DISPENSE_ID),
    ])
  })

  it("should name the person by their key in the status feed's dispense, and no one in the history feed's dispense", () => {
    expect(statusFeedDispense().subject).toStrictEqual(
      decodeReference({
        type: 'Patient',
        identifier: { system: ShoppersIdentifierSystem.PatientId, value: PERSON_ID },
      })
    )
    expect(historyFeedDispense().subject).toBeNull()
  })

  it("should name the prescription of the history feed's dispense by its key", () => {
    expect(historyFeedDispense().authorizingPrescription).toStrictEqual([
      decodeReference({
        type: 'MedicationRequest',
        identifier: { system: ShoppersIdentifierSystem.PrescriptionId, value: PRESCRIPTION_ID },
      }),
    ])
  })

  it("should give both feeds' dispenses for one fill the same key", () => {
    expect(firstIdentifierOf(historyFeedDispense())).toStrictEqual(
      firstIdentifierOf(statusFeedDispense())
    )
  })
})

describe('mergeShoppersResources', () => {
  it("should merge the two feeds' dispenses for a fill to the same dispense in either arrival order", () => {
    expect(mergeShoppersResources(historyFeedDispense(), statusFeedDispense())).toStrictEqual(
      mergeShoppersResources(statusFeedDispense(), historyFeedDispense())
    )
  })

  it("should keep the status feed's subject, status, request link and store link", () => {
    const status = statusFeedDispense()

    const merged = mergeShoppersResources(historyFeedDispense(), status)

    if (merged.resourceType !== 'MedicationDispense') throw new Error('expected a dispense')
    expect({
      subject: merged.subject,
      status: merged.status,
      authorizingPrescription: merged.authorizingPrescription,
      storeLink: merged.location?.reference,
    }).toStrictEqual({
      subject: status.subject,
      status: 'in-progress',
      authorizingPrescription: status.authorizingPrescription,
      storeLink: shoppersStoreLocatorUrl(STORE_ID),
    })
  })

  it("should name the store as the history feed's dispense does, and take its DIN when the status feed's dispense has none", () => {
    const history = historyFeedDispense()

    const merged = mergeShoppersResources(statusFeedDispense(), history)

    if (merged.resourceType !== 'MedicationDispense') throw new Error('expected a dispense')
    expect(merged.location?.display).toBe(STORE_NAME)
    expect(merged.medicationCodeableConcept).toStrictEqual(history.medicationCodeableConcept)
  })

  it("should take the history feed's quantity and hand-over date when the status feed's dispense has none", () => {
    const history = {
      ...historyFeedDispense(),
      whenHandedOver: DateTime.unsafeMake('2026-03-01T00:00:00Z'),
    }
    const status = { ...statusFeedDispense(), quantity: null, whenHandedOver: null }

    const merged = mergeShoppersResources(status, history)

    if (merged.resourceType !== 'MedicationDispense') throw new Error('expected a dispense')
    expect(history.quantity).not.toBeNull()
    expect([merged.quantity, merged.whenHandedOver]).toStrictEqual([
      history.quantity,
      history.whenHandedOver,
    ])
  })

  it("should keep the status feed's medication when it carries a DIN", () => {
    const status = statusFeedDispense('51480840')

    const merged = mergeShoppersResources(historyFeedDispense(), status)

    if (merged.resourceType !== 'MedicationDispense') throw new Error('expected a dispense')
    expect(merged.medicationCodeableConcept).toStrictEqual(status.medicationCodeableConcept)
  })

  it('should keep the later of two dispenses from one feed', () => {
    const earlier = statusFeedDispense()
    const later = statusFeedDispense('51480840')

    expect(mergeShoppersResources(earlier, later)).toBe(later)
  })

  it('should keep the later resource of anything but a dispense', () => {
    const [earlier] = customers()
    const [later] = customers()
    if (earlier === undefined || later === undefined) throw new Error('expected a Patient')

    expect(mergeShoppersResources(earlier, later)).toBe(later)
  })
})

describe('mergedResourcesOf', () => {
  it("should make one of each key's copies by the merge, where the key first appears, and keep the rest", () => {
    const [person] = customers()
    if (person === undefined) throw new Error('expected a Patient')
    const status = statusFeedDispense()
    const history = historyFeedDispense()

    expect(mergedResourcesOf([status, person, history])).toStrictEqual([
      mergeShoppersResources(status, history),
      person,
    ])
  })

  it("should tie the two feeds' copies of a fill by one key, and a prescription by another", () => {
    const request = extract(prescriptionStatusUrlOf(PRESCRIPTION_ID), statusPayload()).find(
      (resource) => resource.resourceType === 'MedicationRequest'
    )
    if (request === undefined) throw new Error('expected a MedicationRequest')

    expect(recordKeyOf(historyFeedDispense())).toStrictEqual(recordKeyOf(statusFeedDispense()))
    expect(recordKeyOf(request)).not.toStrictEqual(recordKeyOf(statusFeedDispense()))
    expect(Option.isSome(recordKeyOf(request))).toBe(true)
  })
})

describe('isFromHistoryFeed', () => {
  it("should tell the history feed's dispense by its naming no one", () => {
    expect([
      isFromHistoryFeed(historyFeedDispense()),
      isFromHistoryFeed(statusFeedDispense()),
    ]).toEqual([true, false])
  })
})
