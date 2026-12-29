import { FhirDateTime } from '@wildflowerhealthio/fhir-r4/data-types'
import type {
  FhirResource,
  MedicationDispense,
  Patient,
} from '@wildflowerhealthio/fhir-r4/resources'
import { harImporter } from '@wildflowerhealthio/har-importer-core'
import { fileSetRecordsOf, FileSet, notesOf } from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry, isSourceFileOf } from '@wildflowerhealthio/importer-core/formats'
import { importFileSetRecordsWithSuggestions } from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  fileSetsOf,
  FindCandidates,
  FindExternalReferenceTargets,
} from '@wildflowerhealthio/importer-core/planning'
import {
  ContentDecodeDiagnostics,
  FileSetNote,
  PickedFile,
} from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  dinOf,
  displayNameOf,
  dosageTextOf,
  medicationRequestsToDoseRegimens,
  repeatsAllowedOf,
  repeatsAvailableOf,
  type MedicationRequestWithId,
} from '@wildflowerhealthio/medication-core/fhir'
import {
  asOfArbitrary,
  type ExpectedPrescription,
} from '@wildflowerhealthio/synthetic-data-fundamentals/test-helpers'
import { Array as Arr, DateTime, Effect, FastCheck as fc, Option, pipe, Predicate } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as ShoppersHar from './shoppers-har.ts'
import { type ShoppersCase, shoppersCaseArbitrary } from './test-helpers.ts'

const UTC = DateTime.zoneMakeOffset(0)

/**
 * Generated family accounts' Shoppers HARs through the real HAR importer
 * (`har-importer-core`'s `harImporter.decode`, which recognizes the traffic
 * through `shoppers-drugmart-source` and synthesizes R4 resources from the
 * portal's JSON), then read the way the medication views read them
 * (`medication-core`).
 *
 * @remarks
 * Every expectation — the Patients, each request's name, DIN, sig, fills left,
 * quantity, supply, status, prescriber and prior-prescription link, every
 * fill's day, DIN and subject, and each dose regimen — is
 * `storyCaseArbitrary`'s own reckoning from the generated inputs, or the
 * portal's rules applied to it here, not the payload builders' code.
 */

const RUNS = numRunsFor({ base: 15 })

/** Each property imports every generated HAR: generous, so a slow runner or a scaled-up run count fits. */
const ROUND_TRIP_TIMEOUT_MILLIS = 60_000

/** Days a prescription stays valid from the day it is written, as Ontario pharmacies apply. */
const VALID_DAYS = 365

/** What one import extracted, source file excluded. */
interface Imported {
  readonly notes: readonly FileSetNote.Type[]
  readonly unreadableFiles: readonly unknown[]
  readonly resources: readonly FhirResource[]
  readonly requests: readonly MedicationRequestWithId[]
  readonly dispenses: readonly MedicationDispense.Type[]
  /** The Patient per managed person, in portal order. */
  readonly personPatients: readonly Patient.Type[]
}

const isDispense = (
  resource: FhirResource
): resource is MedicationDispense.Type & { readonly id: string } =>
  resource.resourceType === 'MedicationDispense'

/**
 * `har` through the HAR importer as one picked file, imported with every
 * suggestion taken onto a server that holds nothing: what the one transaction
 * writes, source file excluded.
 */
const importHar = async (har: string): Promise<Imported> => {
  const picked = await Effect.runPromise(
    PickedFile.precomputeContentHash({
      id: '0:shoppers.har',
      fileName: 'shoppers.har',
      bytes: new TextEncoder().encode(har),
      lastModified: Option.none(),
    })
  )
  const decoded = await Effect.runPromise(harImporter.decode([picked], null))
  const fileSets = await Effect.runPromise(fileSetsOf(harImporter, null, decoded))
  const { resources: written } = await Effect.runPromise(
    importFileSetRecordsWithSuggestions(
      fileSetRecordsOf({ fileSets }),
      FindCandidates.nothingFound,
      FindExternalReferenceTargets.nothingFound
    )
  )
  const resources = written.filter((resource) => !isSourceFileOf('har', resource))
  return {
    notes: fileSets.flatMap((fileSet) => notesOf(formatRegistry, { fileSets }, fileSet)),
    unreadableFiles: [
      ...decoded.unreadableFiles,
      ...fileSets.filter(Predicate.not(FileSet.isRead)),
    ],
    resources,
    requests: resources.flatMap((resource) =>
      resource.resourceType === 'MedicationRequest' && resource.id !== null
        ? [{ ...resource, id: resource.id }]
        : []
    ),
    dispenses: resources.filter(isDispense),
    personPatients: resources.flatMap((resource) =>
      resource.resourceType === 'Patient' ? [resource] : []
    ),
  }
}

/** The note a file set earns for a period that ends before it starts, as its content question words it. */
const PERIOD_ENDS_BEFORE_IT_STARTS_NOTE = pipe(
  Arr.findFirst(
    ContentDecodeDiagnostics.questions,
    ({ id }) => id === 'content/periods-start-before-they-end'
  ),
  Option.flatMap(({ expectation }) => expectation),
  Option.flatMap(({ reviewerNote }) => reviewerNote),
  Option.map(FileSetNote.attentionNeeded),
  Option.getOrThrowWith(() => new Error('The period question states a reviewer’s note'))
)

/** One generated case: an as-of date and a family account. */
interface Run {
  readonly asOf: DateTime.Utc
  readonly shoppersCase: ShoppersCase
}

const runArbitrary: fc.Arbitrary<Run> = fc.record({
  asOf: asOfArbitrary,
  shoppersCase: shoppersCaseArbitrary,
})

/** `check` over each generated case's rendered, then imported, HAR. */
const assertRoundTrip = (check: (run: Run, imported: Imported) => void): Promise<void> =>
  fc.assert(
    fc.asyncProperty(runArbitrary, async (run) => {
      const har = await Effect.runPromise(ShoppersHar.render(run.asOf, run.shoppersCase.account))
      check(run, await importHar(har))
    }),
    { numRuns: RUNS }
  )

/** A generated prescription, with the index of the managed person it belongs to. */
interface PatientPrescription {
  readonly patientIndex: number
  readonly expected: ExpectedPrescription
  /** The prescriber's name as the pharmacy prints it. */
  readonly prescriber: string
  /** The product's brand name, which the portal names a prescription by. */
  readonly brandName: string
}

const prescriptionsOf = ({ patients }: ShoppersCase): readonly PatientPrescription[] =>
  patients.flatMap(({ story, expected }, patientIndex) =>
    expected.map((each) => {
      const prescription = story.prescriptions.find(({ key }) => key === each.key)
      return {
        patientIndex,
        expected: each,
        prescriber: prescription?.prescriber.display ?? '',
        brandName: prescription?.product.brandName ?? '',
      }
    })
  )

/** The calendar day `days` from the as-of day, worked out here. */
const isoDateOn = (asOf: DateTime.Utc, days: number): string =>
  DateTime.formatIsoDate(DateTime.add(DateTime.startOf(asOf, 'day'), { days }))

/** The UTC day `dateTime` starts on, as the story writes its days. */
const isoDateOf = (dateTime: FhirDateTime.Type | null | undefined): string | null =>
  dateTime === null || dateTime === undefined
    ? null
    : DateTime.formatIsoDate(FhirDateTime.startIn(UTC, dateTime))

/**
 * The imported request for `each`: its patient's, dated (the importer's
 * `authoredOn` is the last fill) on its last fill day — which a generated
 * story never shares between two prescriptions.
 */
const requestFor = (
  asOf: DateTime.Utc,
  imported: Imported,
  { patientIndex, expected }: PatientPrescription
): MedicationRequestWithId | undefined => {
  const patient = imported.personPatients[patientIndex]
  return imported.requests.find(
    (request) =>
      request.subject.reference === `Patient/${patient?.id}` &&
      isoDateOf(request.authoredOn) === isoDateOn(asOf, expected.lastFillDay)
  )
}

const prescriptionNumberOf = (request: MedicationRequestWithId | undefined): string | null =>
  request?.identifier.find(({ system }) => system === null)?.value ?? null

/** The dispenses that name `request` as their authorizing prescription. */
const dispensesOf = (
  imported: Imported,
  request: MedicationRequestWithId
): readonly MedicationDispense.Type[] =>
  imported.dispenses.filter((dispense) =>
    dispense.authorizingPrescription.some(
      (reference) => reference.reference === `MedicationRequest/${request.id}`
    )
  )

/**
 * Who a dispense names as its subject: its literal reference, or, for one
 * that names its subject by identifier alone, that identifier's
 * `system|value`.
 */
const subjectOf = ({ subject }: MedicationDispense.Type): string | undefined =>
  subject?.reference ??
  (subject?.identifier == null
    ? undefined
    : `${subject.identifier.system?.href}|${subject.identifier.value}`)

/**
 * Whether the portal files the prescription as archived: stopped, or
 * continued by a later prescription for the same drug.
 */
const isArchived = (expected: ExpectedPrescription): boolean =>
  expected.status === 'stopped' || expected.nextKey !== null

/** Whether the prescription's validity has run out by the as-of day. */
const isExpired = (expected: ExpectedPrescription): boolean => expected.writtenDay + VALID_DAYS <= 0

/**
 * The portal's machine status: unable to renew online once archived or
 * expired, else refillable while repeats remain, else renewable.
 */
const statusCodeOf = (expected: ExpectedPrescription): string => {
  if (isArchived(expected) || isExpired(expected)) return 'UNABLE_TO_RENEW_ONLINE'
  return expected.repeatsAvailable > 0 ? 'READY_FOR_REFILL' : 'READY_FOR_RENEW'
}

/** Whether the prescription is current: neither archived nor expired. */
const isCurrent = (expected: ExpectedPrescription): boolean =>
  !isArchived(expected) && !isExpired(expected)

/** The importer's status: `active` while current, else `stopped`. */
const requestStatusOf = (expected: ExpectedPrescription): 'active' | 'stopped' =>
  isCurrent(expected) ? 'active' : 'stopped'

/**
 * The days one fill lasts, as the import states it: the portal names a next
 * fill, one supply after the last, only for a current prescription with a
 * repeat left; any other states no supply.
 */
const supplyDaysOf = (expected: ExpectedPrescription): number | null =>
  isCurrent(expected) && expected.repeatsAvailable > 0 ? expected.supplyDays : null

describe(
  'ShoppersHar.render through the HAR importer',
  { timeout: ROUND_TRIP_TIMEOUT_MILLIS },
  () => {
    test('property: claims every XHR and no page', async () => {
      await assertRoundTrip((_run, imported) => {
        const pagesNoImporterReads = [
          FileSetNote.routine(
            'Matched no importer: https://mypharmacy.shoppersdrugmart.ca/en/login'
          ),
          FileSetNote.routine(
            'Matched no importer: https://mypharmacy.shoppersdrugmart.ca/en/healthdashboard/'
          ),
          FileSetNote.routine(
            'Matched no importer: https://mypharmacy.shoppersdrugmart.ca/en/prescription-dashboard/?nav=featured-services/prescription-icon'
          ),
          FileSetNote.routine(
            'Matched no importer: https://mypharmacy.shoppersdrugmart.ca/en/prescription-history'
          ),
        ]
        expect(imported.unreadableFiles).toEqual([])
        // A prescription whose expiry falls before its last fill earns the period note:
        // Shoppers builds `validityPeriod` from `lastFillDate` to `nextFillDate ?? expiryDate`.
        expect([
          pagesNoImporterReads,
          [...pagesNoImporterReads, PERIOD_ENDS_BEFORE_IT_STARTS_NOTE],
        ]).toContainEqual(imported.notes)
      })
    })

    test("property: a one-person account's email and phone are its person's, and a family's are nobody's", async () => {
      await assertRoundTrip(({ shoppersCase }, imported) => {
        const { account } = shoppersCase
        const telecomOf = (index: number): readonly string[] =>
          (imported.personPatients[index]?.telecom ?? []).map(
            (telecom) => `${telecom.system} ${telecom.value}`
          )
        account.patients.forEach((managed, index) => {
          const own = [`phone ${managed.phoneNumber}`]
          const accountContacts =
            account.patients.length === 1
              ? [`email ${managed.story.person.email}`, `phone ${account.phoneNumber}`]
              : []
          expect(telecomOf(index)).toEqual([...new Set([...own, ...accountContacts])])
        })
      })
    })

    test('property: yields a Patient per managed person, and none for the account', async () => {
      await assertRoundTrip(({ shoppersCase }, imported) => {
        expect(
          imported.personPatients.map((patient) => [
            patient.name[0]?.given,
            patient.name[0]?.family,
            patient.link,
          ])
        ).toEqual(
          shoppersCase.patients.map(({ story: { person } }) => [
            [person.givenName],
            person.familyName,
            [],
          ])
        )
      })
    })

    test('property: yields a request per prescription, and a dispense per fill', async () => {
      await assertRoundTrip(({ shoppersCase }, imported) => {
        const prescriptions = prescriptionsOf(shoppersCase)
        const fillCount = prescriptions.reduce(
          (count, { expected }) => count + expected.fillDays.length,
          0
        )
        expect(imported.requests).toHaveLength(prescriptions.length)
        // The history feed lists every fill and the status feed each latest again; the
        // import merges the two feeds' dispenses for a latest fill into one.
        expect(imported.dispenses).toHaveLength(fillCount)
        expect(new Set(imported.dispenses.map((dispense) => dispense.id)).size).toBe(fillCount)
        // The feeds name each prescriber by printed name alone, so Place
        // adds one implied Practitioner per distinct name, whitespace collapsed.
        const prescriberCount = new Set(
          prescriptions.map(({ prescriber }) => prescriber.trim().replaceAll(/\s+/g, ' '))
        ).size
        expect(imported.resources).toHaveLength(
          shoppersCase.patients.length + prescriptions.length + fillCount + prescriberCount
        )
      })
    })

    test('property: every request reads as its generated inputs say', async () => {
      await assertRoundTrip(({ asOf, shoppersCase }, imported) => {
        for (const each of prescriptionsOf(shoppersCase)) {
          const { expected } = each
          const request = requestFor(asOf, imported, each)
          expect(request, expected.key).toBeDefined()
          if (request === undefined) continue
          expect({
            name: displayNameOf(request),
            din: dinOf(request),
            sig: dosageTextOf(request),
            fillsLeft: repeatsAllowedOf(request),
            repeatsAvailable: repeatsAvailableOf(request),
            quantity: request.dispenseRequest?.quantity?.value,
            supplyDays: request.dispenseRequest?.expectedSupplyDuration?.value ?? null,
            status: request.status,
            statusCode: request.statusReason?.coding[0]?.code,
            requester: request.requester?.display,
            requesterIdentifier: request.requester?.identifier?.value,
          }).toEqual({
            name: each.brandName,
            din: expected.din,
            sig: expected.sig,
            // The portal states fills left, which the importer writes as the repeats allowed.
            fillsLeft: expected.repeatsAvailable,
            repeatsAvailable: null,
            quantity: expected.quantity,
            supplyDays: supplyDaysOf(expected),
            status: requestStatusOf(expected),
            statusCode: statusCodeOf(expected),
            requester: each.prescriber,
            requesterIdentifier: each.prescriber,
          })
        }
      })
    })

    test('property: every request links the prescription it continues by number', async () => {
      await assertRoundTrip(({ asOf, shoppersCase }, imported) => {
        const prescriptions = prescriptionsOf(shoppersCase)
        for (const each of prescriptions) {
          const previous = prescriptions.find(
            ({ expected }) => expected.key === each.expected.previousKey
          )
          const request = requestFor(asOf, imported, each)
          expect(request?.priorPrescription?.identifier?.value ?? null, each.expected.key).toBe(
            previous === undefined
              ? null
              : prescriptionNumberOf(requestFor(asOf, imported, previous))
          )
        }
      })
    })

    test('property: every fill is a completed dispense, with the DIN it dispensed', async () => {
      await assertRoundTrip(({ asOf, shoppersCase }, imported) => {
        for (const each of prescriptionsOf(shoppersCase)) {
          const { expected } = each
          const request = requestFor(asOf, imported, each)
          const dispenses = request === undefined ? [] : dispensesOf(imported, request)
          expect(
            dispenses
              .map((dispense) => [
                isoDateOf(dispense.whenHandedOver),
                dispense.medicationCodeableConcept?.coding[0]?.code,
              ])
              .toSorted(([left], [right]) => String(left).localeCompare(String(right))),
            expected.key
          ).toEqual(expected.fillDays.map((day) => [isoDateOn(asOf, day), expected.din]))
          expect(
            new Set(dispenses.map((dispense) => `${dispense.status} ${dispense.quantity?.value}`))
          ).toEqual(new Set([`completed ${expected.quantity}`]))
        }
      })
    })

    // The history feed names only the account; the import files each
    // of its fills on the person its prescription is for.
    test('property: every fill names the patient its prescription is for', async () => {
      await assertRoundTrip(({ asOf, shoppersCase }, imported) => {
        for (const each of prescriptionsOf(shoppersCase)) {
          const request = requestFor(asOf, imported, each)
          expect(
            (request === undefined ? [] : dispensesOf(imported, request))
              .map((dispense) => `${isoDateOf(dispense.whenHandedOver)} ${subjectOf(dispense)}`)
              .toSorted(),
            each.expected.key
          ).toEqual(
            each.expected.fillDays
              .map((day) => `${isoDateOn(asOf, day)} ${request?.subject.reference}`)
              .toSorted()
          )
        }
      })
    })

    test('property: medication-core amortizes a daily dose over each prescription that states its supply', async () => {
      await assertRoundTrip(({ asOf, shoppersCase }, imported) => {
        const prescriptions = prescriptionsOf(shoppersCase)
        const batch = medicationRequestsToDoseRegimens(UTC, imported.requests)
        // A request with no supply states no dose either, so it plots nothing.
        const withSupply = prescriptions.filter(({ expected }) => supplyDaysOf(expected) !== null)
        expect({ undated: batch.undated, dropped: batch.dropped }).toEqual({
          undated: 0,
          dropped: prescriptions.length - withSupply.length,
        })
        for (const each of prescriptions) {
          const { expected } = each
          const request = requestFor(asOf, imported, each)
          const regimen = batch.regimens.find(({ requestId }) => requestId === request?.id)
          const supplyDays = supplyDaysOf(expected)
          expect(
            regimen === undefined
              ? null
              : {
                  amount: regimen.amount,
                  unit: regimen.unit,
                  per: regimen.per,
                  derivation: regimen.derivation,
                  status: regimen.status,
                  start: isoDateOf(regimen.start),
                  end: isoDateOf(regimen.end),
                },
            expected.key
          ).toEqual(
            supplyDays === null
              ? null
              : {
                  // One fill's tablets over the days it lasts; the portal states no strength.
                  amount: expected.quantity / supplyDays,
                  unit: null,
                  per: 'd',
                  derivation: 'amortized',
                  status: 'active',
                  // From the last fill to the next, which the import states as the fill window.
                  start: isoDateOn(asOf, expected.lastFillDay),
                  end: isoDateOn(asOf, expected.lastFillDay + supplyDays),
                }
          )
        }
      })
    })
  }
)
