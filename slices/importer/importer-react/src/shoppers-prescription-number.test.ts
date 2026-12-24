// @vitest-environment node
import { Server, StoredResource } from '@wildflowerhealthio/fhir-r4-in-process-server'
import {
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/in-process'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import { CodeableConcept, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  literalReferenceOf,
  type MedicationRequest,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { IncomingResource, OnePerRecord } from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import { importWithSuggestions } from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
} from '@wildflowerhealthio/importer-core/planning'
import { positionedTextExtractorPdfjs } from '@wildflowerhealthio/positioned-text-web'
import { ShoppersIdentifierSystem } from '@wildflowerhealthio/shoppers-drugmart-source'
import { Array as Arr, Effect, Option, Order, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ADA,
  captureOf,
  GRACE,
  type Household,
  SHARED_NUMBER,
} from './shoppers-captures.test-helpers.ts'

/**
 * Covers that a Shoppers prescription number never makes two people's
 * prescriptions one: captures of the portal imported with every suggestion
 * taken, matched against and written to a FHIR server that may already hold
 * another person's prescription under the same number.
 */

/** The system a stored prescription number carries when it has one, as no Shoppers import writes. */
const QUALIFIED_NUMBER_SYSTEM =
  'https://mypharmacy.shoppersdrugmart.ca/fhir/identifier/prescription-number'

const decodeSeed = Schema.decodeUnknownSync(Schema.Array(StoredResource.IdentifiedResource))
const decodeStored = Schema.decodeUnknownSync(StoredResourceSchema)

const serverHolding = (...stored: readonly unknown[]): Server.Type =>
  Effect.runSync(Server.make({ baseUrl: IN_PROCESS_BASE_URL, seedResources: decodeSeed(stored) }))

/**
 * `households`' captures imported onto `server` in one import, every
 * suggestion taken, and written.
 *
 * @returns Why each `MedicationRequest` was suggested what it was, in plan order
 */
const importOnto = async (
  server: Server.Type,
  ...households: readonly Household[]
): Promise<readonly string[]> => {
  const { runSmart } = inProcessSmartRuntime({ server, launchPatientId: Option.none() })
  const { resolution, resources } = await runSmart(
    importWithSuggestions(
      formatRegistry,
      households.map(captureOf),
      FindCandidates.findCandidatesOnServer,
      FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
    ).pipe(Effect.provide(positionedTextExtractorPdfjs))
  )
  const outcomes = await runSmart(persistTransactionBundle(resources))
  expect(outcomes.every(({ ok }) => ok)).toBe(true)
  return OnePerRecord.inOrder(resolution).flatMap(({ entry }) =>
    IncomingResource.resourceTypeOf(entry) === 'MedicationRequest'
      ? [entry.suggestion.reason._tag]
      : []
  )
}

/** A prescription or a fill on a server: its drug, the name of whom it is for, and the drug of the prescription a fill links to. */
interface MedicationRow {
  readonly drug: string | null
  readonly patient: string | null
  readonly prescription?: string | null
}

/** The drug `medication` names. */
const drugOf = ({
  medicationCodeableConcept,
}: Pick<MedicationRequest.Type, 'medicationCodeableConcept'>): string | null =>
  Option.fromNullable(medicationCodeableConcept).pipe(
    Option.flatMap(CodeableConcept.labelOrCode),
    Option.getOrNull
  )

/** Rows by their text, so a list reads the same whatever ids its records are stored under. */
const ROW_ORDER: Order.Order<MedicationRow> = Order.mapInput(Order.string, (row) =>
  JSON.stringify(row)
)

/** Every prescription and every fill `server` holds, each list in {@link ROW_ORDER}. */
const medicationsOn = (
  server: Server.Type
): {
  readonly prescriptions: readonly MedicationRow[]
  readonly fills: readonly MedicationRow[]
} => {
  const stored = Effect.runSync(server.storedResources).map((resource) =>
    decodeStored(StoredResource.jsonOf(resource))
  )
  const named = (reference: ReferenceType | null | undefined): (typeof stored)[number] | null =>
    stored.find((resource) => literalReferenceOf(resource) === reference?.reference) ?? null
  const patientOf = (subject: ReferenceType | null): string | null => {
    const patient = named(subject)
    return patient?.resourceType === 'Patient' ? (patient.name[0]?.given[0] ?? null) : null
  }
  const inOrder = (rows: readonly MedicationRow[]): readonly MedicationRow[] =>
    Arr.sort(rows, ROW_ORDER)
  return {
    prescriptions: inOrder(
      stored.flatMap((resource) =>
        resource.resourceType === 'MedicationRequest'
          ? [
              {
                drug: drugOf(resource),
                patient: patientOf(resource.subject),
              },
            ]
          : []
      )
    ),
    fills: inOrder(
      stored.flatMap((resource) => {
        if (resource.resourceType !== 'MedicationDispense') return []
        const prescription = named(resource.authorizingPrescription[0])
        return [
          {
            drug: drugOf(resource),
            patient: patientOf(resource.subject),
            prescription:
              prescription?.resourceType === 'MedicationRequest' ? drugOf(prescription) : null,
          },
        ]
      })
    ),
  }
}

/** A prescription of Grace's stored with `identifier`, under an id no import derives, beside her Patient. */
const storedForGrace = (identifier: readonly unknown[]): readonly unknown[] => [
  {
    resourceType: 'Patient',
    id: 'grace',
    identifier: [{ system: ShoppersIdentifierSystem.PatientId, value: GRACE.patientId }],
    name: [{ given: ['Grace'] }],
  },
  {
    resourceType: 'MedicationRequest',
    id: 'grace-stored-rx',
    identifier,
    status: 'active',
    intent: 'order',
    subject: { reference: 'Patient/grace' },
    medicationCodeableConcept: { text: 'Lipitor' },
  },
]

const ADAS_PRESCRIPTION = { drug: 'Amoxil', patient: 'Ada' }
const ADAS_FILL = { ...ADAS_PRESCRIPTION, prescription: 'Amoxil' }
const GRACES_PRESCRIPTION = { drug: 'Lipitor', patient: 'Grace' }
const GRACES_FILL = { ...GRACES_PRESCRIPTION, prescription: 'Lipitor' }

describe('a Shoppers import and a prescription number two people share', () => {
  it("should save a prescription as new beside a stranger's imported earlier, each with its own drug, patient and fills", async () => {
    // Arrange
    const server = serverHolding()
    await importOnto(server, GRACE)

    // Act
    const reasons = await importOnto(server, ADA)

    // Assert
    expect({ reasons, ...medicationsOn(server) }).toEqual({
      reasons: ['NoMatch'],
      prescriptions: [ADAS_PRESCRIPTION, GRACES_PRESCRIPTION],
      fills: [ADAS_FILL, ADAS_FILL, GRACES_FILL, GRACES_FILL],
    })
  })

  it("should save a prescription as new beside a stranger's stored with the number in a system", async () => {
    // Arrange
    const server = serverHolding(
      ...storedForGrace([
        { system: ShoppersIdentifierSystem.PrescriptionId, value: 'Grace-rx' },
        { system: QUALIFIED_NUMBER_SYSTEM, value: String(SHARED_NUMBER) },
      ])
    )

    // Act
    const reasons = await importOnto(server, ADA)

    // Assert
    expect({ reasons, ...medicationsOn(server) }).toEqual({
      reasons: ['NoMatch'],
      prescriptions: [ADAS_PRESCRIPTION, GRACES_PRESCRIPTION],
      fills: [ADAS_FILL, ADAS_FILL],
    })
  })

  it("should leave out a fill with no prescriptionId, not link it to a stranger's prescription stored under its number", async () => {
    // Arrange
    const server = serverHolding(
      ...storedForGrace([{ system: QUALIFIED_NUMBER_SYSTEM, value: String(SHARED_NUMBER) }])
    )
    const historyFills = ADA.historyFills.map((fill) => ({ ...fill, prescriptionId: undefined }))

    // Act
    await importOnto(server, { ...ADA, historyFills })

    // Assert — the latest fill, from the status feed, has its prescription's
    // id; the other names no patient, so it is suggested not added.
    expect(medicationsOn(server).fills).toEqual([ADAS_FILL])
  })

  it('should leave out a fill with no prescriptionId, not put it on the stranger whose prescription in another file has its number', async () => {
    // Arrange — Ada's capture has her history and not her prescription.
    const server = serverHolding()
    const historyFills = ADA.historyFills.map((fill) => ({ ...fill, prescriptionId: undefined }))

    // Act
    await importOnto(server, { ...ADA, prescription: null, historyFills }, GRACE)

    // Assert
    expect(medicationsOn(server).fills).toEqual([GRACES_FILL, GRACES_FILL])
  })

  it("should keep two people's prescriptions apart in one import", async () => {
    // Arrange
    const server = serverHolding()

    // Act
    const reasons = await importOnto(server, ADA, GRACE)

    // Assert
    expect({ reasons, ...medicationsOn(server) }).toEqual({
      reasons: ['NoMatch', 'NoMatch'],
      prescriptions: [ADAS_PRESCRIPTION, GRACES_PRESCRIPTION],
      fills: [ADAS_FILL, ADAS_FILL, GRACES_FILL, GRACES_FILL],
    })
  })

  it('should merge a prescription imported again into its stored record, found by its key', async () => {
    // Arrange
    const server = serverHolding(
      ...storedForGrace([
        { system: ShoppersIdentifierSystem.PrescriptionId, value: 'Grace-rx' },
        { system: QUALIFIED_NUMBER_SYSTEM, value: String(SHARED_NUMBER) },
      ])
    )

    // Act
    const reasons = [await importOnto(server, GRACE), await importOnto(server, GRACE)]

    // Assert
    expect({ reasons, ...medicationsOn(server) }).toEqual({
      reasons: [['IdentityMatchCertain'], ['IdentityMatchCertain']],
      prescriptions: [GRACES_PRESCRIPTION],
      fills: [GRACES_FILL, GRACES_FILL],
    })
  })
})
