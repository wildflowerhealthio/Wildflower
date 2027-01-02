import { HttpClient, HttpClientResponse } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { FhirR4ResourcesRouterContext, type RunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Snapshot, type SnapshotFile } from '@wildflowerhealthio/synthetic-data-core-js'
import {
  importRexallPerson,
  importShoppersFamily,
  rexallPersonCaseArbitrary,
  shoppersFamilyCaseArbitrary,
} from '@wildflowerhealthio/synthetic-data-core-js/test-helpers'
import { DateTime, Effect, Either, FastCheck as fc, Layer, Schema } from 'effect'
import type { JSX, ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  COMPLETE_HEADING,
  FAILED_HEADING,
  PARTIAL_HEADING,
  UNANSWERED_HEADING,
} from './load-results.tsx'
import { SyntheticDataScreen } from './synthetic-data-screen.tsx'

/**
 * The whole load, driven through the real screen → `synthetic-data-core-js`
 * reader → `persistBatchBundle` path. Two seams are stubbed: `fetch`, which
 * serves an assembled snapshot of real importer output from memory, and the
 * router's authed runner, whose `HttpClient` records every batch bundle and
 * answers each entry. The assertions read what reached the FHIR server.
 */

/**
 * jsdom's `TextEncoder` hands back a `Uint8Array` from another realm, which
 * the HAR codec's `Uint8ArrayFromSelf` schemas reject on `instanceof`, so a
 * generated HAR would import to nothing — a jsdom artifact, as
 * `importer-react`'s screen test records. The codec builds its encoder when
 * its module loads, so the encoder is replaced before any import, with one
 * that re-wraps its output through the ambient `Uint8Array`: the one realm a
 * browser has.
 */
vi.hoisted(() => {
  const AmbientTextEncoder = globalThis.TextEncoder
  class RealmSafeTextEncoder extends AmbientTextEncoder {
    override encode(input?: string): Uint8Array<ArrayBuffer> {
      return new Uint8Array(super.encode(input))
    }
  }
  globalThis.TextEncoder = RealmSafeTextEncoder
})

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunAuthed => currentRunAuthed }
})

const ROOT = 'https://data.example/sets/demo/'

const COMMIT = '0123456789abcdef0123456789abcdef01234567'

const AS_OF = DateTime.unsafeMake('2026-09-28T12:00:00.000Z')

/** Generous: building the snapshot runs two imports. */
const SETUP_TIMEOUT_MILLIS = 60_000

/** A load writes a few hundred resources through the stub server. */
const LOAD_TIMEOUT_MILLIS = 10_000

/** A test waits for a load, and then reads the page. */
const TEST_TIMEOUT_MILLIS = 2 * LOAD_TIMEOUT_MILLIS

let files: readonly SnapshotFile.Any[]
let resourcesByMember: ReadonlyMap<string, readonly FhirResource[]>
let currentRunAuthed: RunAuthed
let bundles: RecordedEntry[][]
let fetched: { readonly url: string; readonly credentials: RequestCredentials | undefined }[]
let queryClient: QueryClient

const labelOf = (resource: FhirResource): string => `${resource.resourceType}/${resource.id}`

/** The distinct `Type/id`s of `resources`. */
const labelsOf = (resources: readonly FhirResource[]): readonly string[] =>
  [...new Set(resources.map(labelOf))].toSorted()

beforeAll(async () => {
  const [rexallCase] = fc.sample(rexallPersonCaseArbitrary, { numRuns: 1, seed: 41 })
  const [familyCase] = fc.sample(shoppersFamilyCaseArbitrary, { numRuns: 1, seed: 43 })
  if (rexallCase === undefined || familyCase === undefined) throw new Error('expected samples')
  const rexall = (await importRexallPerson(rexallCase)).resources
  const family = (await importShoppersFamily(familyCase, 'family.har')).resources
  resourcesByMember = new Map([
    ['person-1', rexall],
    ['person-2', family],
  ])
  const snapshot = Either.getOrThrow(
    Snapshot.assemble(AS_OF, COMMIT, [
      {
        member: { key: 'person-1', displayName: 'Sam Okoye', summary: 'Pharmacy and an X-ray.' },
        resources: rexall,
      },
      {
        member: { key: 'person-2', displayName: 'Riley Singh', summary: 'A family account.' },
        resources: family,
      },
    ])
  )
  files = Either.getOrThrow(Snapshot.filesOf(snapshot))
}, SETUP_TIMEOUT_MILLIS)

beforeEach(() => {
  bundles = []
  fetched = []
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  currentRunAuthed = recordingServer({})
  serve(files)
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('SyntheticDataScreen', () => {
  it('reads the snapshot at the address it starts with, and lists everyone in it, checked', async () => {
    render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })

    const people = await screen.findByRole('group', { name: 'People to load' })
    const boxes = within(people).getAllByRole('checkbox')
    expect(boxes.map((box) => box.closest('label')?.textContent)).toEqual([
      expect.stringContaining('Sam Okoye'),
      expect.stringContaining('Riley Singh'),
    ])
    expect(boxes.every((box) => box instanceof HTMLInputElement && box.checked)).toBe(true)
    expect(screen.getByText(/As of 2026-09-28/)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Load 2 people' })).toBeDefined()
    expect(fetched).toEqual([{ url: `${ROOT}index.json`, credentials: 'omit' }])
    expect(bundles).toHaveLength(0)
  })

  it(
    'writes every chosen resource once, after what it references, with each source file carried inline',
    async () => {
      render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })
      await userEvent.click(await screen.findByRole('button', { name: 'Load 2 people' }))

      await screen.findByRole(
        'heading',
        { name: COMPLETE_HEADING },
        { timeout: LOAD_TIMEOUT_MILLIS }
      )
      const everyone = [...resourcesByMember.values()].flat()
      const written = bundles.flat()
      expect(written.map((entry) => entry.label).toSorted()).toEqual(labelsOf(everyone))
      expect(screen.getByRole('status').textContent).toBe(
        `Wrote ${written.length} of ${written.length} resources.`
      )

      // Every reference to a written resource names one an earlier bundle wrote.
      const bundleOf = new Map(
        bundles.flatMap((bundle, index) => bundle.map((entry) => [entry.label, index] as const))
      )
      for (const entry of written) {
        for (const reference of entry.references) {
          const target = bundleOf.get(reference)
          if (target !== undefined) expect(target).toBeLessThan(bundleOf.get(entry.label) ?? -1)
        }
      }
      for (const bundle of bundles) {
        expect(bundle.length).toBeLessThanOrEqual(Snapshot.WriteOrder.MAX_BUNDLE_ENTRIES)
      }

      // Each source file is written with its file's bytes as data, as the import stored it.
      const sourceFiles = everyone.filter(
        (resource) =>
          resource.resourceType === 'DocumentReference' &&
          resource.content[0]?.attachment.data !== null
      )
      expect(sourceFiles.length).toBeGreaterThan(0)
      for (const sourceFile of sourceFiles) {
        const entry = written.find(({ label }) => label === labelOf(sourceFile))
        const attachment =
          sourceFile.resourceType === 'DocumentReference' ? sourceFile.content[0]?.attachment : null
        expect(entry?.attachment).toEqual({ data: attachment?.data, url: undefined })
      }
      // A file per person and one per source file, from the snapshot's own host, without credentials.
      expect(fetched.map(({ url }) => url.slice(ROOT.length)).toSorted()).toEqual([
        'dicom/chest-x-ray.dcm',
        'har/family.har',
        'har/rexall.har',
        'index.json',
        'people/person-1.json',
        'people/person-2.json',
      ])
      expect(fetched.every(({ url }) => url.startsWith(ROOT))).toBe(true)
      expect(new Set(fetched.map(({ credentials }) => credentials))).toEqual(new Set(['omit']))
    },
    TEST_TIMEOUT_MILLIS
  )

  it(
    'writes only the people left checked',
    async () => {
      render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })
      await userEvent.click(await screen.findByRole('checkbox', { name: /Riley Singh/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Load 1 person' }))

      await screen.findByRole(
        'heading',
        { name: COMPLETE_HEADING },
        { timeout: LOAD_TIMEOUT_MILLIS }
      )
      expect(
        bundles
          .flat()
          .map((entry) => entry.label)
          .toSorted()
      ).toEqual(labelsOf(resourcesByMember.get('person-1') ?? []))
    },
    TEST_TIMEOUT_MILLIS
  )

  it(
    'writes nothing when a source file is not the file its DocumentReference describes',
    async () => {
      const har = files.find((file) => file.path === 'har/family.har')
      if (har?._tag !== 'Bytes') throw new Error('expected the family HAR')
      const tampered = new Uint8Array(har.bytes)
      tampered[0] = (tampered[0] ?? 0) ^ 0xff
      serve(files.map((file) => (file.path === har.path ? { ...har, bytes: tampered } : file)))
      render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })

      await userEvent.click(await screen.findByRole('button', { name: 'Load 2 people' }))

      const alert = await screen.findByRole('alert', {}, { timeout: LOAD_TIMEOUT_MILLIS })
      expect(alert.textContent).toContain('Nothing was written: 1 file could not be read.')
      expect(alert.textContent).toContain('har/family.har')
      expect(alert.textContent).toContain('SHA-256')
      expect(bundles).toHaveLength(0)
    },
    TEST_TIMEOUT_MILLIS
  )

  it(
    'counts the files read, and lists every one that could not be, writing nothing',
    async () => {
      const servedRest = files.filter(
        ({ path }) => path !== 'har/rexall.har' && path !== 'people/person-2.json'
      )
      serve(servedRest)
      const serveRest = globalThis.fetch
      const image = Promise.withResolvers<undefined>()
      vi.stubGlobal('fetch', async (input: URL, init?: RequestInit): Promise<Response> => {
        if (input.href.endsWith('.dcm')) await image.promise
        return serveRest(input, init)
      })
      render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })
      await userEvent.click(await screen.findByRole('button', { name: 'Load 2 people' }))

      // Two people and the first one's HAR; the X-ray is still on its way.
      await screen.findByText('Reading files… 3 of 5', {}, { timeout: LOAD_TIMEOUT_MILLIS })
      image.resolve(undefined)

      const alert = await screen.findByRole('alert', {}, { timeout: LOAD_TIMEOUT_MILLIS })
      expect(
        within(alert)
          .getAllByRole('listitem')
          .map((item) => item.textContent)
      ).toEqual([
        'people/person-2.json The server answered 404 Not Found.',
        'har/rexall.har The server answered 404 Not Found.',
      ])
      expect(bundles).toHaveLength(0)
    },
    TEST_TIMEOUT_MILLIS
  )

  it(
    'shows the resources the server rejected, with its messages, and still writes the rest',
    async () => {
      currentRunAuthed = recordingServer({
        rejects: (label) => label.startsWith('MedicationRequest/'),
      })
      render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })
      await userEvent.click(await screen.findByRole('button', { name: 'Load 2 people' }))

      await screen.findByRole(
        'heading',
        { name: PARTIAL_HEADING },
        { timeout: LOAD_TIMEOUT_MILLIS }
      )
      const everyone = [...resourcesByMember.values()].flat()
      const rejected = labelsOf(everyone).filter((label) => label.startsWith('MedicationRequest/'))
      expect(rejected.length).toBeGreaterThan(0)
      const total = labelsOf(everyone).length
      expect(screen.getByRole('status').textContent).toBe(
        `Wrote ${total - rejected.length} of ${total} resources.`
      )
      const failed = screen.getByText(/^422 Unprocessable Entity ·/).closest('details')
      expect(failed?.open).toBe(true)
      expect(failed?.textContent).toContain('A MedicationRequest is not welcome here.')
    },
    TEST_TIMEOUT_MILLIS
  )

  it.each([
    {
      answer: 'refuses every resource',
      status: 403,
      heading: FAILED_HEADING,
      says: /^Wrote 0 of /,
    },
    {
      answer: 'cannot be reached through its gateway',
      status: 504,
      heading: UNANSWERED_HEADING,
      says: /may or may not have been written/,
    },
  ])(
    'says "$heading" when the server $answer',
    async ({ status, heading, says }) => {
      currentRunAuthed = recordingServer({ answersEveryBundleWith: status })
      render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })

      await userEvent.click(await screen.findByRole('button', { name: 'Load 2 people' }))

      await screen.findByRole('heading', { name: heading }, { timeout: LOAD_TIMEOUT_MILLIS })
      expect(screen.getByRole('status').textContent).toMatch(says)
    },
    TEST_TIMEOUT_MILLIS
  )

  it('names what is wrong with an address instead of reading it', async () => {
    render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })
    await screen.findByRole('group', { name: 'People to load' })
    const field = screen.getByRole('textbox', { name: 'Snapshot' })

    await userEvent.clear(field)
    await userEvent.type(field, 'ftp://data.example/sets/demo/')
    await userEvent.click(screen.getByRole('button', { name: 'Read snapshot' }))

    expect(screen.getByRole('alert').textContent).toBe(
      'The address must start https:// or http://.'
    )
    expect(fetched).toHaveLength(1)
  })

  it('says why a snapshot could not be read', async () => {
    serve([])
    render(<SyntheticDataScreen initialSnapshotAddress={ROOT} />, { wrapper: withQueryClient })

    expect((await screen.findByText(/^Could not load the snapshot:/)).textContent).toBe(
      'Could not load the snapshot: index.json: The server answered 404 Not Found.'
    )
  })
})

// Helpers

/** One entry of a recorded batch bundle: what it wrote, what it references, its attachment. */
interface RecordedEntry {
  readonly label: string
  readonly references: ReadonlySet<string>
  readonly attachment: { readonly data: unknown; readonly url: unknown } | undefined
}

/** `files`, served at {@link ROOT} by a stubbed `fetch` that records each request. */
const serve = (served: readonly SnapshotFile.Any[]): void => {
  const byUrl = new Map(served.map((file) => [new URL(file.path, ROOT).href, file]))
  vi.stubGlobal('fetch', (input: URL | string, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    fetched.push({ url, credentials: init?.credentials })
    const file = byUrl.get(url)
    return Promise.resolve(
      file === undefined
        ? new Response('', { status: 404, statusText: 'Not Found' })
        : new Response(file._tag === 'Text' ? file.text : new Uint8Array(file.bytes), {
            status: 200,
          })
    )
  })
}

/** Just what the tests read of a written batch bundle. */
const BundleBody = Schema.parseJson(
  Schema.Struct({
    entry: Schema.Array(
      Schema.Struct({
        request: Schema.Struct({ method: Schema.String, url: Schema.String }),
        resource: Schema.Unknown,
      })
    ),
  })
)

const AttachmentOf = Schema.Struct({
  content: Schema.Array(
    Schema.Struct({
      attachment: Schema.Struct({
        data: Schema.optional(Schema.NullOr(Schema.String)),
        url: Schema.optional(Schema.Unknown),
      }),
    })
  ),
})

const RELATIVE_REFERENCE = /^[A-Z][A-Za-z]*\/[A-Za-z0-9\-.]{1,64}$/

/** Every relative reference in a written resource's JSON. */
const referencesIn = (json: unknown, found = new Set<string>()): Set<string> => {
  if (Array.isArray(json)) {
    for (const item of json) referencesIn(item, found)
  } else if (typeof json === 'object' && json !== null) {
    for (const [key, value] of Object.entries(json)) {
      if (key === 'reference' && typeof value === 'string' && RELATIVE_REFERENCE.test(value)) {
        found.add(value)
      } else {
        referencesIn(value, found)
      }
    }
  }
  return found
}

/**
 * An authed runner over a stub FHIR server that records every batch bundle
 * and answers each entry `201 Created`, or `422` with an OperationOutcome for
 * the entries `rejects` names, or every whole bundle with the status
 * `answersEveryBundleWith`.
 */
const recordingServer = (config: {
  readonly rejects?: (label: string) => boolean
  readonly answersEveryBundleWith?: number
}): RunAuthed => {
  const httpLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      const text =
        request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : ''
      const { entry } = Schema.decodeUnknownSync(BundleBody)(text)
      bundles.push(
        entry.map(({ request: entryRequest, resource }) => {
          const attachment = Either.getOrUndefined(
            Schema.decodeUnknownEither(AttachmentOf)(resource)
          )?.content[0]?.attachment
          return {
            label: entryRequest.url,
            references: referencesIn(resource),
            attachment:
              attachment === undefined
                ? undefined
                : { data: attachment.data ?? undefined, url: attachment.url ?? undefined },
          }
        })
      )
      if (config.answersEveryBundleWith !== undefined) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response('', { status: config.answersEveryBundleWith })
          )
        )
      }
      const response = {
        resourceType: 'Bundle',
        type: 'batch-response',
        entry: entry.map(({ request: entryRequest }) =>
          config.rejects?.(entryRequest.url) === true
            ? {
                response: {
                  status: '422 Unprocessable Entity',
                  outcome: {
                    resourceType: 'OperationOutcome',
                    issue: [
                      {
                        severity: 'error',
                        code: 'business-rule',
                        diagnostics: 'A MedicationRequest is not welcome here.',
                      },
                    ],
                  },
                },
              }
            : { response: { status: '201 Created' } }
        ),
      }
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(response), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        )
      )
    })
  )
  return <A, E>(
    effect: Effect.Effect<A, E, HttpClient.HttpClient | FhirR4ResourcesHttpApiClient>
  ): Promise<A> =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(
          FhirR4ResourcesRouterContext.sliceRuntimeLayer.pipe(Layer.provideMerge(httpLayer))
        ),
        Effect.scoped
      )
    )
}

const withQueryClient = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)
