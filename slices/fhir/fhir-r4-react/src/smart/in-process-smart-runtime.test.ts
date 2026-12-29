import { Server, StoredResource } from '@wildflowerhealthio/fhir-r4-in-process-server'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import { Observation, Patient } from '@wildflowerhealthio/fhir-r4/resources'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  emptyServerSmartRuntime,
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from './in-process.ts'
import {
  decodeFhirBaseUrl,
  EMPTY_IN_PROCESS_BASE_URL,
  fetchAllResourcePages,
  fetchObservationPage,
  fetchPatient,
  isInProcessBaseUrl,
  RESOURCE_PAGE_SIZE,
  SmartClient,
  type SmartRuntime,
} from './index.ts'

/** Resources as a client writes them, decoded as the server reads them. */
const identified = Schema.decodeUnknownSync(Schema.Array(StoredResource.IdentifiedResource))

const PATIENT = { resourceType: 'Patient' as const, id: 'p-1', name: [{ family: 'Marsh' }] }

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

/** `count` ids, in the order the server answers resources that tie in its sort: by id. */
const observationIds = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `o-${String(index).padStart(3, '0')}`)

/** Every page of `p-1`'s Observations, as the ids read, in order, and the entries dropped. */
const readObservationIds = async (
  runtime: SmartRuntime
): Promise<{
  readonly ids: readonly (string | null)[]
  readonly droppedEntryCount: number
}> => {
  const { items, droppedEntryCount } = await runtime.runSmart(
    fetchAllResourcePages(fetchObservationPage, 'p-1')
  )
  return { ids: items.map(({ id }) => id), droppedEntryCount }
}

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

  test.each([
    0,
    1,
    RESOURCE_PAGE_SIZE,
    RESOURCE_PAGE_SIZE + 1,
    RESOURCE_PAGE_SIZE * 2,
    RESOURCE_PAGE_SIZE * 2 + 1,
  ])('reads every page of a search, each of the patient’s %i resources once', async (count) => {
    const ids = observationIds(count)
    const runtime = seededRuntime([
      PATIENT,
      observationJson('of-another', 'p-2'),
      ...ids.map((id) => observationJson(id)),
    ])

    expect(await readObservationIds(runtime)).toEqual({ ids, droppedEntryCount: 0 })
  })

  test.each([
    'https://in-process.invalid',
    'https://in-process.invalid/fhir',
    'https://in-process.invalid/a/b/',
  ])('reads the pages after the first from a server based at %s', async (baseUrl) => {
    const ids = observationIds(RESOURCE_PAGE_SIZE + 1)
    const runtime = seededRuntime(
      ids.map((id) => observationJson(id)),
      new URL(baseUrl)
    )

    expect(await readObservationIds(runtime)).toEqual({ ids, droppedEntryCount: 0 })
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

describe('emptyServerSmartRuntime', () => {
  /** What the server under `runtime` answers a search of every Patient with. */
  const searchPatients = (runtime: SmartRuntime): Promise<unknown> =>
    runtime.runSmart(Effect.flatMap(SmartClient, (client) => client.request('Patient')))

  test('connects to a server that holds nobody, with no token, no launch patient and every FHIR scope', async () => {
    const runtime = await Effect.runPromise(emptyServerSmartRuntime)
    const { fhirBaseUrl, accessToken, launchPatientId, grantedScopes } = runtime.connection

    expect({
      fhirBaseUrl,
      accessToken,
      launchPatientId,
      grantedScopes: grantedScopes.map((scope) => scope.serialize()),
    }).toEqual({
      fhirBaseUrl: EMPTY_IN_PROCESS_BASE_URL.href,
      accessToken: Option.none(),
      launchPatientId: Option.none(),
      grantedScopes: ['system/*.cruds'],
    })
    expect(await searchPatients(runtime)).toMatchObject({
      resourceType: 'Bundle',
      type: 'searchset',
      entry: [],
    })
  })

  test('makes another server each run, without what was written to the last', async () => {
    const written = await Effect.runPromise(emptyServerSmartRuntime)
    await written.runSmart(
      Effect.flatMap(SmartClient, (client) => client.create({ resource: PATIENT }))
    )

    const next = await Effect.runPromise(emptyServerSmartRuntime)

    expect(await searchPatients(written)).toMatchObject({
      entry: [{ resource: { name: PATIENT.name } }],
    })
    expect(await searchPatients(next)).toMatchObject({ entry: [] })
  })
})

describe('isInProcessBaseUrl', () => {
  test.each([
    { fhirBaseUrl: IN_PROCESS_BASE_URL.href, inProcess: true },
    { fhirBaseUrl: EMPTY_IN_PROCESS_BASE_URL.href, inProcess: true },
    { fhirBaseUrl: `${EMPTY_IN_PROCESS_BASE_URL.href}/`, inProcess: true },
    { fhirBaseUrl: `${IN_PROCESS_BASE_URL.origin}/other`, inProcess: false },
    { fhirBaseUrl: 'https://ehr.example/empty/fhir', inProcess: false },
  ])('is $inProcess for $fhirBaseUrl', ({ fhirBaseUrl, inProcess }) => {
    expect(isInProcessBaseUrl(decodeFhirBaseUrl(fhirBaseUrl))).toBe(inProcess)
  })
})
