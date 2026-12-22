// @vitest-environment node
import { Server, type StoredResource } from '@wildflowerhealthio/fhir-r4-in-process-server'
import { SmartClient } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/in-process'
import {
  type FhirResource,
  FhirResourceSchema,
  hasId,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Snapshot, type SnapshotFile } from '@wildflowerhealthio/synthetic-data-core-js'
import {
  importRexallPerson,
  importShoppersFamily,
  rexallPersonCaseArbitrary,
  shoppersFamilyCaseArbitrary,
} from '@wildflowerhealthio/synthetic-data-core-js/test-helpers'
import { DateTime, Effect, Either, FastCheck as fc, Option, Schema } from 'effect'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { fetchDemoSeed } from './demo-seed.ts'

/**
 * A snapshot of real importer output, served by a stubbed `fetch`, seeded
 * into the real in-process server and read back through the `SmartRuntime` an
 * app runs on.
 */

const ROOT = new URL('https://data.example/sets/demo/')

const AS_OF = DateTime.unsafeMake('2026-09-28T12:00:00.000Z')

/** Generous: building the snapshot runs two imports. */
const SETUP_TIMEOUT_MILLIS = 60_000

let files: readonly SnapshotFile.Any[]
let pharmacyPersonResources: readonly FhirResource[]
let familyResources: readonly FhirResource[]
let fetchedUrls: string[]

beforeAll(async () => {
  const [pharmacyPerson] = fc.sample(rexallPersonCaseArbitrary, { numRuns: 1, seed: 41 })
  const [family] = fc.sample(shoppersFamilyCaseArbitrary, { numRuns: 1, seed: 43 })
  if (pharmacyPerson === undefined || family === undefined) throw new Error('expected samples')
  pharmacyPersonResources = (await importRexallPerson(pharmacyPerson)).resources
  familyResources = (await importShoppersFamily(family, 'family.har')).resources
  files = snapshotFilesOf([
    {
      member: { key: 'person-1', displayName: 'Sam Okoye', summary: 'Pharmacy and an X-ray.' },
      resources: pharmacyPersonResources,
    },
    {
      member: { key: 'person-2', displayName: 'Riley Singh', summary: 'A family account.' },
      resources: familyResources,
    },
  ])
}, SETUP_TIMEOUT_MILLIS)

beforeEach(() => {
  fetchedUrls = []
  serve(files)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchDemoSeed', () => {
  it('seeds a server that answers an app with every record of everyone asked for', async () => {
    const expected = byLiteralReference([...pharmacyPersonResources, ...familyResources])

    const answered = await readThroughApp(
      await seedOf(['person-1', 'person-2']),
      Object.keys(expected)
    )

    expect(
      Object.keys(expected).filter((reference) => reference.startsWith('Patient/'))
    ).not.toEqual([])
    expect(withoutWriteStamps(answered)).toEqual(withoutWriteStamps(expected))
  })

  it('fetches and seeds nobody else', async () => {
    const seed = await seedOf(['person-1'])

    const references = Object.keys(byLiteralReference(pharmacyPersonResources))
    expect(seed.map(({ resourceType, id }) => `${resourceType}/${id}`).toSorted()).toEqual(
      references.toSorted()
    )
    expect(fetchedPaths()).toEqual([
      'dicom/chest-x-ray.dcm',
      'har/rexall.har',
      'index.json',
      'people/person-1.json',
    ])
  })

  it(
    'seeds four people, one with a watch history, in ten requests',
    async () => {
      const watchHistory = Array.from({ length: WATCH_READINGS }, (_, index) =>
        decodeResource({
          resourceType: 'Observation',
          id: `watch-${index}`,
          status: 'final',
          code: { text: 'Heart rate' },
          valueQuantity: { value: 60 + (index % 40), unit: '/min' },
        })
      )
      const sharedPrescriber = decodeResource({ resourceType: 'Practitioner', id: 'prescriber' })
      const [wornWatch, spouse, child] = await Promise.all(
        fc
          .sample(shoppersFamilyCaseArbitrary, { numRuns: 3, seed: 47 })
          .map(async (account, index) => {
            const { resources } = await importShoppersFamily(account, `account-${index}.har`)
            // Accounts that name one prescriber share the record of them, so it names no one HAR.
            return resources.map((resource) =>
              resource.resourceType === 'Practitioner' ? { ...resource, meta: null } : resource
            )
          })
      )
      if (wornWatch === undefined || spouse === undefined || child === undefined) {
        throw new Error('expected three accounts')
      }
      const members = [
        { key: 'parent', resources: pharmacyPersonResources },
        { key: 'watch-wearer', resources: [...wornWatch, ...watchHistory, sharedPrescriber] },
        { key: 'spouse', resources: [...spouse, sharedPrescriber] },
        { key: 'child', resources: child },
      ]
      serve(
        snapshotFilesOf(
          members.map(({ key, resources }) => ({
            member: { key, displayName: key, summary: '' },
            resources,
          }))
        )
      )

      const seed = await seedOf(members.map(({ key }) => key))

      // index.json, a file per person, four HARs and an X-ray.
      expect(fetchedUrls).toHaveLength(1 + 4 + 5)
      const expected = byLiteralReference(members.flatMap(({ resources }) => resources))
      expect(Object.keys(expected).length).toBeGreaterThan(WATCH_READINGS)
      expect(seed.map(({ resourceType, id }) => `${resourceType}/${id}`).toSorted()).toEqual(
        Object.keys(expected).toSorted()
      )
      const watchReferences = watchHistory.filter(hasId).map(literalReferenceOf)
      const answered = await readThroughApp(seed, watchReferences)
      expect(withoutWriteStamps(answered)).toEqual(
        withoutWriteStamps(byLiteralReference(watchHistory))
      )
    },
    SETUP_TIMEOUT_MILLIS
  )

  it('dates a record that says no lastUpdated at the snapshot’s as-of, and keeps one that does', async () => {
    const saidLastUpdated = '2026-03-04T05:06:07.000Z'
    serve(
      snapshotFilesOf([
        {
          member: { key: 'person-3', displayName: 'Ana Reyes', summary: 'Two Patients.' },
          resources: [
            decodeResource({ resourceType: 'Patient', id: 'undated' }),
            decodeResource({
              resourceType: 'Patient',
              id: 'dated',
              meta: { lastUpdated: saidLastUpdated },
            }),
          ],
        },
      ])
    )

    const seed = await seedOf(['person-3'])

    expect(Object.fromEntries(seed.map(({ id, meta }) => [id, meta?.['lastUpdated']]))).toEqual({
      undated: DateTime.formatIso(AS_OF),
      dated: saidLastUpdated,
    })
  })

  it('fails for someone the snapshot does not list, before fetching any record', async () => {
    const failure = await Effect.runPromise(
      Effect.flip(fetchDemoSeed({ snapshotRoot: ROOT, memberKeys: new Set(['person-1', 'gone']) }))
    )

    expect(failure.message).toBe('index.json: It does not list gone.')
    expect(fetchedUrls).toEqual([new URL('index.json', ROOT).href])
  })

  it('fails naming a file the snapshot’s host does not serve', async () => {
    const serveRest = globalThis.fetch
    vi.stubGlobal('fetch', (url: URL) =>
      url.href.endsWith('people/person-2.json')
        ? Promise.resolve(new Response('', { status: 429, statusText: 'Too Many Requests' }))
        : serveRest(url)
    )

    const failure = await Effect.runPromise(
      Effect.flip(
        fetchDemoSeed({ snapshotRoot: ROOT, memberKeys: new Set(['person-1', 'person-2']) })
      )
    )

    expect(failure.message).toBe('people/person-2.json: The server answered 429 Too Many Requests.')
  })
})

// Helpers

/** How long a watch history the four people's demo holds: the published one's order of size. */
const WATCH_READINGS = 2_100

/** The path of every file fetched, in path order. */
const fetchedPaths = (): readonly string[] =>
  fetchedUrls.map((url) => url.slice(ROOT.href.length)).toSorted()

const seedOf = (
  memberKeys: readonly string[]
): Promise<readonly StoredResource.IdentifiedResource[]> =>
  Effect.runPromise(fetchDemoSeed({ snapshotRoot: ROOT, memberKeys: new Set(memberKeys) }))

type SnapshotMembers = Parameters<typeof Snapshot.assemble>[2]

/** The files of a snapshot of `members`, as of {@link AS_OF}. */
const snapshotFilesOf = (members: SnapshotMembers): readonly SnapshotFile.Any[] =>
  Snapshot.assemble(AS_OF, '0123456789abcdef0123456789abcdef01234567', members).pipe(
    Either.flatMap(Snapshot.filesOf),
    Either.getOrThrow
  )

/** `served`, at {@link ROOT}, by a stubbed `fetch` that records each URL. */
const serve = (served: readonly SnapshotFile.Any[]): void => {
  const filesByUrl = new Map(served.map((file) => [new URL(file.path, ROOT).href, file]))
  vi.stubGlobal('fetch', (url: URL): Promise<Response> => {
    fetchedUrls.push(url.href)
    const file = filesByUrl.get(url.href)
    if (file === undefined) return Promise.resolve(new Response('', { status: 404 }))
    return Promise.resolve(
      new Response(file._tag === 'Text' ? file.text : new Uint8Array(file.bytes))
    )
  })
}

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

const throughJson = Schema.encodeSync(Schema.parseJson(FhirResourceSchema))

const readBack = Schema.decodeSync(Schema.parseJson(FhirResourceSchema))

/** Resources by the address each is read at, as read from their JSON; where one repeats, its last copy, as the import leaves it. */
type ResourcesByLiteralReference = Readonly<Record<string, FhirResource>>

const byLiteralReference = (resources: readonly FhirResource[]): ResourcesByLiteralReference =>
  Object.fromEntries(
    resources
      .filter(hasId)
      .map((resource) => [literalReferenceOf(resource), readBack(throughJson(resource))])
  )

/** What an app on a server seeded with `seed` reads at each of `literalReferences`. */
const readThroughApp = async (
  seed: readonly StoredResource.IdentifiedResource[],
  literalReferences: readonly string[]
): Promise<ResourcesByLiteralReference> => {
  const server = await Effect.runPromise(
    Server.make({ baseUrl: IN_PROCESS_BASE_URL, seedResources: seed })
  )
  const answers = await inProcessSmartRuntime({ server, launchPatientId: Option.none() }).runSmart(
    Effect.flatMap(SmartClient, (client) => Effect.forEach(literalReferences, client.request))
  )
  return byLiteralReference(answers.map((answer) => decodeResource(answer)))
}

/** `resources` without the version and time a server's write stamps on each. */
const withoutWriteStamps = (resources: ResourcesByLiteralReference): unknown =>
  Object.fromEntries(
    Object.entries(resources).map(([literalReference, { meta, ...resource }]) => [
      literalReference,
      { ...resource, source: meta?.source ?? null, profile: meta?.profile ?? [] },
    ])
  )
