// @vitest-environment node
import { Server, StoredResource } from '@wildflowerhealthio/fhir-r4-in-process-server'
import {
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/in-process'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import { IncomingResource, OnePerRecord } from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import { importWithSuggestions } from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
} from '@wildflowerhealthio/importer-core/planning'
import { positionedTextExtractorPdfjs } from '@wildflowerhealthio/positioned-text-web'
import {
  CarebookIdentifierSystem,
  REXALL_STU3_BASE_URL,
  REXALL_STU3_PATIENT_SYSTEM,
} from '@wildflowerhealthio/rexall-be-well-source'
import { Array as Arr, Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type Prescription, searchsetHar } from './rexall-captures.test-helpers.ts'

/**
 * Covers that neither of carebook's external ids makes two records one:
 * captures of the Rexall portal imported with every suggestion taken,
 * matched against and written to a FHIR server that holds a prescription
 * sharing one of them.
 */

const ADAS: Prescription = {
  id: 'ada-rx',
  patientUid: 'ada',
  drug: 'Amoxil',
  externalId: '9534360',
  authorizingId: 'ada-authorizing',
}
/** Another person's, under Ada's external id. */
const GRACES: Prescription = {
  id: 'grace-rx',
  patientUid: 'grace',
  drug: 'Lipitor',
  externalId: ADAS.externalId,
  authorizingId: 'grace-authorizing',
}
/** Ada's own refill, authorized by the prescription that authorized the original. */
const ADAS_REFILL: Prescription = {
  ...ADAS,
  id: 'ada-refill',
  drug: 'Amoxil refill',
  externalId: '9534361',
}

/** `prescription`'s request and dispense stored under ids no import derives, its external ids in carebook's systems. */
const storedInSystems = (prescription: Prescription): readonly unknown[] =>
  (['MedicationRequest', 'MedicationDispense'] as const).map((resourceType) => ({
    resourceType,
    id: `stored-${resourceType}`,
    identifier: [
      { system: `${REXALL_STU3_BASE_URL}/${resourceType}`, value: prescription.id },
      {
        system: CarebookIdentifierSystem.MedicationRequestExternalId,
        value: prescription.externalId,
      },
      {
        system: CarebookIdentifierSystem.MedicationRequestExternalAuthorizingId,
        value: prescription.authorizingId,
      },
    ],
    ...(resourceType === 'MedicationRequest'
      ? { status: 'active', intent: 'order' }
      : { status: 'completed' }),
    medicationCodeableConcept: { text: prescription.drug },
    subject: {
      type: 'Patient',
      identifier: { system: REXALL_STU3_PATIENT_SYSTEM, value: prescription.patientUid },
    },
  }))

const decodeSeed = Schema.decodeUnknownSync(Schema.Array(StoredResource.IdentifiedResource))

const serverHolding = (...stored: readonly unknown[]): Server.Type =>
  Effect.runSync(Server.make({ baseUrl: IN_PROCESS_BASE_URL, seedResources: decodeSeed(stored) }))

/**
 * A capture of `prescriptions` imported onto `server`, every suggestion
 * taken, and written.
 *
 * @returns Why each request and dispense was suggested what it was, in plan order
 */
const importOnto = async (
  server: Server.Type,
  ...prescriptions: readonly Prescription[]
): Promise<readonly string[]> => {
  const { runSmart } = inProcessSmartRuntime({ server, launchPatientId: Option.none() })
  const { resolution, resources } = await runSmart(
    importWithSuggestions(
      formatRegistry,
      [searchsetHar(prescriptions)],
      FindCandidates.findCandidatesOnServer,
      FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
    ).pipe(Effect.provide(positionedTextExtractorPdfjs))
  )
  const outcomes = await runSmart(persistTransactionBundle(resources))
  expect(outcomes.every(({ ok }) => ok)).toBe(true)
  return OnePerRecord.inOrder(resolution).flatMap(({ entry }) =>
    IncomingResource.resourceTypeOf(entry) === 'DocumentReference'
      ? []
      : [`${IncomingResource.resourceTypeOf(entry)} ${entry.suggestion.reason._tag}`]
  )
}

/** What the test reads of a stored resource: a medication's drug and whom it is for, by their uid. */
const StoredMedication = Schema.Struct({
  resourceType: Schema.Literal('MedicationRequest', 'MedicationDispense'),
  medicationCodeableConcept: Schema.Struct({ text: Schema.String }),
  subject: Schema.Struct({ identifier: Schema.Struct({ value: Schema.String }) }),
})

const decodeStoredMedication = Schema.decodeUnknownOption(StoredMedication)

/** Every request and dispense `server` holds, as `<type> <drug> for <uid>`, in text order. */
const medicationsOn = (server: Server.Type): readonly string[] =>
  Arr.filterMap(Effect.runSync(server.storedResources), (stored) =>
    Option.map(
      decodeStoredMedication(StoredResource.jsonOf(stored)),
      ({ resourceType, medicationCodeableConcept, subject }) =>
        `${resourceType} ${medicationCodeableConcept.text} for ${subject.identifier.value}`
    )
  ).toSorted()

/** `prescription`'s rows in {@link medicationsOn}. */
const rowsOf = ({ drug, patientUid }: Prescription): readonly string[] => [
  `MedicationDispense ${drug} for ${patientUid}`,
  `MedicationRequest ${drug} for ${patientUid}`,
]

const BOTH_NEW = ['MedicationRequest NoMatch', 'MedicationDispense NoMatch']
const BOTH_MATCHED = [
  'MedicationRequest IdentityMatchCertain',
  'MedicationDispense IdentityMatchCertain',
]

describe("a Rexall import and carebook's external ids", () => {
  it("should save a prescription as new beside a stranger's imported earlier under its external id", async () => {
    // Arrange
    const server = serverHolding()
    await importOnto(server, GRACES)

    // Act
    const reasons = await importOnto(server, ADAS)

    // Assert
    expect({ reasons, medications: medicationsOn(server) }).toEqual({
      reasons: BOTH_NEW,
      medications: [...rowsOf(ADAS), ...rowsOf(GRACES)].toSorted(),
    })
  })

  it('should save a refill as new beside its original, though one prescription authorized both', async () => {
    // Arrange
    const server = serverHolding()
    await importOnto(server, ADAS)

    // Act
    const reasons = await importOnto(server, ADAS_REFILL)

    // Assert
    expect({ reasons, medications: medicationsOn(server) }).toEqual({
      reasons: BOTH_NEW,
      medications: [...rowsOf(ADAS), ...rowsOf(ADAS_REFILL)].toSorted(),
    })
  })

  it('should keep two people’s prescriptions and a refill apart in one import', async () => {
    // Arrange
    const server = serverHolding()

    // Act
    await importOnto(server, ADAS, ADAS_REFILL, GRACES)

    // Assert
    expect(medicationsOn(server)).toEqual(
      [...rowsOf(ADAS), ...rowsOf(ADAS_REFILL), ...rowsOf(GRACES)].toSorted()
    )
  })

  it("should save a prescription as new beside a stranger's stored with the external id in carebook's system", async () => {
    // Arrange
    const server = serverHolding(...storedInSystems(GRACES))

    // Act
    const reasons = await importOnto(server, ADAS)

    // Assert
    expect({ reasons, medications: medicationsOn(server) }).toEqual({
      reasons: BOTH_NEW,
      medications: [...rowsOf(ADAS), ...rowsOf(GRACES)].toSorted(),
    })
  })

  it("should merge a prescription imported again into its record stored with the external ids in carebook's systems, found by its key", async () => {
    // Arrange — carebook gives the prescription another external id since.
    const server = serverHolding(...storedInSystems(GRACES))

    // Act
    const reasons = await importOnto(server, { ...GRACES, externalId: 'another' })

    // Assert
    expect({ reasons, medications: medicationsOn(server) }).toEqual({
      reasons: BOTH_MATCHED,
      medications: rowsOf(GRACES),
    })
  })
})
