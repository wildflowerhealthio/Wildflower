import { Server, StoredResource } from '@wildflowerhealthio/fhir-r4-in-process-server'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import { Observation, Patient } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { IN_PROCESS_BASE_URL, inProcessSmartRuntime } from './in-process.ts'
import {
  fetchAllResourcePages,
  fetchObservationPage,
  fetchPatient,
  RESOURCE_PAGE_SIZE,
  SmartClient,
  type SmartRuntime,
} from './index.ts'

/** Resources as a client writes them, decoded as the server reads them. */
const identified = Schema.decodeUnknownSync(Schema.Array(StoredResource.IdentifiedResource))

const PATIENT = { resourceType: 'Patient', id: 'p-1', name: [{ family: 'Marsh' }] }

/** An Observation of `patientId`, as FHIR JSON. */
const observationJson = (
  id: string,
  patientId = 'p-1'
): {
  readonly resourceType: 'Observation'
  readonly id: string
  readonly [field: string]: unknown
} => ({
  resourceType: 'Observation',
  id,
  status: 'final',
  code: { text: 'Weight' },
  subject: { reference: `Patient/${patientId}` },
})

/** A runtime with no launch patient, on a server at `baseUrl` holding `seedResources`. */
const seededRuntime = (
  seedResources: readonly unknown[],
  baseUrl: URL = IN_PROCESS_BASE_URL
): SmartRuntime =>
  inProcessSmartRuntime({
    server: Effect.runSync(Server.make({ baseUrl, seedResources: identified(seedResources) })),
    launchPatientId: Option.none(),
  })

describe('inProcessSmartRuntime', () => {
  test('connects to the server at its base, with no token, the patient given and every FHIR scope', () => {
    const { connection } = inProcessSmartRuntime({
      server: Effect.runSync(Server.make({ baseUrl: IN_PROCESS_BASE_URL, seedResources: [] })),
      launchPatientId: Option.some('p-1'),
    })

    expect({
      fhirBaseUrl: connection.fhirBaseUrl,
      accessToken: connection.accessToken,
      launchPatientId: connection.launchPatientId,
      grantedScopes: connection.grantedScopes.map((scope) => scope.serialize()),
    }).toEqual({
      fhirBaseUrl: IN_PROCESS_BASE_URL.href,
      accessToken: Option.none(),
      launchPatientId: Option.some('p-1'),
      grantedScopes: ['system/*.cruds'],
    })
  })

  test('reads every page of a search, each of the patient’s resources once, wherever the server’s base is', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: RESOURCE_PAGE_SIZE * 2 + 1 }),
        fc.constantFrom(
          'https://in-process.invalid',
          'https://in-process.invalid/fhir',
          'https://in-process.invalid/a/b/'
        ),
        async (count, base) => {
          const ids = Array.from({ length: count }, (_, index) => `o-${index}`)
          const runtime = seededRuntime(
            [
              PATIENT,
              observationJson('of-another', 'p-2'),
              ...ids.map((id) => observationJson(id)),
            ],
            new URL(base)
          )

          const { items, droppedEntryCount } = await runtime.runSmart(
            fetchAllResourcePages(fetchObservationPage, 'p-1')
          )

          expect(items).toHaveLength(count)
          expect(new Set(items.map(({ id }) => id))).toEqual(new Set(ids))
          expect(droppedEntryCount).toBe(0)
        }
      ),
      { numRuns: numRunsFor({ base: 15 }) }
    )
  })

  test('writes a transaction the readers then read', async () => {
    const runtime = seededRuntime([])
    const patient = Schema.decodeUnknownSync(Patient.Schema)(PATIENT)
    const observation = Schema.decodeUnknownSync(Observation.Schema)(observationJson('o-1'))

    const { outcomes, readPatient, readObservations } = await runtime.runSmart(
      Effect.gen(function* () {
        return {
          outcomes: yield* persistTransactionBundle([
            { ...patient, id: 'p-1' },
            { ...observation, id: 'o-1' },
          ]),
          readPatient: yield* fetchPatient('p-1'),
          readObservations: yield* fetchAllResourcePages(fetchObservationPage, 'p-1'),
        }
      })
    )

    expect(outcomes.map(({ status }) => status)).toEqual(['201 Created', '201 Created'])
    expect(Option.map(readPatient, ({ name }) => name[0]?.family)).toEqual(Option.some('Marsh'))
    expect(readObservations.items.map(({ id }) => id)).toEqual(['o-1'])
  })

  test('refuses an update made against a version that is no longer the stored one', async () => {
    const runtime = seededRuntime([observationJson('o-1')])
    const update = Effect.flatMap(SmartClient, (client) =>
      client.update({ resource: observationJson('o-1'), versionId: '1' })
    )

    const written = await runtime.runSmart(update)
    const refused = await runtime.runSmart(Effect.flip(update))

    expect(written.versionId).toEqual(Option.some('2'))
    expect(refused.failure).toEqual({ kind: 'precondition-failed' })
  })

  test('keeps what was written when the runtime is released', async () => {
    const runtime = seededRuntime([])
    await runtime.runSmart(
      Effect.flatMap(SmartClient, (client) =>
        client.create({ resource: observationJson('ignored') })
      )
    )

    await runtime.release()

    const { items } = await runtime.runSmart(fetchAllResourcePages(fetchObservationPage, 'p-1'))
    expect(items).toHaveLength(1)
  })
})
