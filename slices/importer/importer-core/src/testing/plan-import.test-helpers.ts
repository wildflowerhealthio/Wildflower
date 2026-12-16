import { HttpClient, HttpClientRequest, HttpClientResponse } from '@effect/platform'
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  type DecodedRecord,
  type FormatDecode,
  PickedFile,
  Section,
  SectionedList,
  FileSetId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Effect, Either, type Exit, Layer, Option, Schema } from 'effect'
import { fileSetRecordsOf } from '../domain/plan/planned-batch.ts'
import * as FileSetRecord from '../domain/records/file-set-record.ts'
import { fileSetsOf } from '../planning/read-files/file-sets-of.ts'
import type { PlacingFormat } from '../planning/read-files/place-decoded.ts'

/**
 * Builders for the tests of building the import plan: the test format, its one
 * picked file, the records it decodes, file-set records of them, and an in-memory
 * FHIR server that answers `POST <Type>/_search` by `identifier` (every
 * stored resource of the type for a name-stage search) and a `POST /` batch
 * of reads by literal reference, recording each request.
 */

const TEST_ORIGIN = 'http://fhir.test'
const SOURCE = 'https://source.example/id'
const NAMES = 'https://pharmacy.example/practitioner-name'

const sourceFileFormat: PickedFile.FormatValue = {
  coding: { system: 'https://example.test/fhir/CodeSystem/source-file', code: 'example' },
  contentType: 'application/octet-stream',
  descriptionPrefix: 'Example: ',
}

const PICKED_FILE: PickedFile.WithContentHash = await Effect.runPromise(
  PickedFile.precomputeContentHash({
    id: '0:a.test',
    fileName: 'a.test',
    bytes: new Uint8Array([1, 2, 3]),
  })
)

/** A detached resource of the wire `fields`. */
const detached = (fields: object): DetachedResource.Type =>
  Either.getOrThrow(DetachedResource.decodeUnknownEither(FhirResourceSchema)(fields))

/** A stored resource of the wire `fields`. */
const stored = (fields: object): FhirResourceWithId =>
  Schema.decodeUnknownSync(StoredResourceSchema)(fields)

const tyraWire = {
  resourceType: 'Patient',
  identifier: [{ system: SOURCE, value: 'tyra' }],
  name: [{ family: 'Ashford', given: ['Tyra'] }],
  birthDate: '1990-01-02',
}

const observationWire = {
  resourceType: 'Observation',
  identifier: [{ system: SOURCE, value: 'a1c-1' }],
  status: 'final',
  code: { text: 'A1c' },
}

const prescriptionWire = {
  resourceType: 'MedicationRequest',
  identifier: [{ system: SOURCE, value: 'rx-1' }],
  status: 'active',
  intent: 'order',
  medicationCodeableConcept: { text: 'Metformin' },
  subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
  requester: {
    type: 'Practitioner',
    identifier: { system: NAMES, value: 'Dr. Brown' },
    display: 'Dr. Brown',
  },
}

/** The id the import derives for the record of `resourceType` keyed by `value` in {@link SOURCE}. */
const derivedId = (resourceType: string, value: string): string =>
  localResourceId(SOURCE, resourceType, value)

/** The file-set record of `resource` the test's one file brings under `fileSetScopedKey`. */
const fileSetRecordOf = (
  resource: DetachedResource.Type,
  fileSetScopedKey: string
): FileSetRecord.Type =>
  FileSetRecord.fromParts({
    fileSetId: FileSetId.make('har', [PICKED_FILE]),
    batchScopedKey: `${PICKED_FILE.id}/${fileSetScopedKey}`,
    designation: fileSetScopedKey,
    isImplied: false,
    resource,
    sourceUrl: Option.none(),
    provisionalId: Option.match(DetachedResource.keyIdentifierOf(resource), {
      onNone: () => ({ _tag: 'Minted', id: `minted/${fileSetScopedKey}` }) as const,
      onSome: ({ value }) =>
        ({ _tag: 'Derived', id: derivedId(resource.resourceType, value) }) as const,
    }),
  })

/** A stored resource as the server holds it: its wire JSON. */
interface Wire {
  readonly resourceType: string
  readonly id: string
  readonly identifier?: readonly { readonly system?: string; readonly value?: string }[]
}

const wireOf = (resource: FhirResourceWithId): Wire =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the encoded resource carries at least these fields
  Schema.encodeSync(FhirResourceSchema)(resource) as Wire

/** A batch request's GET urls; the test sends nothing else to `/`. */
const batchUrlsOf = (raw: string): readonly string[] => {
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- the body this suite's own batch carries
  const bundle: { readonly entry: readonly { readonly request: { readonly url: string } }[] } =
    JSON.parse(raw)
  return bundle.entry.map(({ request }) => request.url)
}

/** The answer to a search: the stored resources of its type carrying any of its identifier tokens, or, for a name-stage search, every one. */
const searchAnswer = (
  storedWires: readonly Wire[],
  resourceType: string,
  form: URLSearchParams
): object => {
  const identifier = form.get('identifier')
  const tokens = identifier === null ? null : identifier.split(',')
  return {
    resourceType: 'Bundle',
    type: 'searchset',
    entry: storedWires
      .filter(
        (resource) =>
          resource.resourceType === resourceType &&
          (tokens === null ||
            (resource.identifier ?? []).some(({ system, value }) =>
              tokens.includes(`${system}|${value}`)
            ))
      )
      .map((resource) => ({ resource, search: { mode: 'match' } })),
  }
}

/** The answer to a batch of reads: for each, the stored resource under the literal reference `answeredLiteralReferenceOf` gives, else a 404. */
const batchAnswer = (
  storedWires: readonly Wire[],
  answeredLiteralReferenceOf: (readLiteralReference: string) => string,
  urls: readonly string[]
): object => ({
  resourceType: 'Bundle',
  type: 'batch-response',
  entry: urls.map((url) => {
    const found = storedWires.find(
      ({ resourceType, id }) => `${resourceType}/${id}` === answeredLiteralReferenceOf(url)
    )
    return found === undefined
      ? { response: { status: '404 Not Found' } }
      : { response: { status: '200 OK' }, resource: found }
  }),
})

/** The two kinds of request Find candidates sends: a search, or a batch of reads. */
type RequestKind = 'search' | 'read'

/** How the in-memory server treats a request before it answers. */
interface ServerBehaviour {
  /** The kind of request the server refuses with a `500`; `None` for a server that answers every request. */
  readonly refuses: Option.Option<RequestKind>
  /** What the server waits for before it answers a request of `kind`. */
  readonly beforeAnswering: (kind: RequestKind) => Effect.Effect<void>
  /** The literal reference whose stored resource the server answers a read of `readLiteralReference` with: the one read, for a server that reads truly. */
  readonly answeredLiteralReferenceOf: (readLiteralReference: string) => string
}

/** A server that answers every request at once. */
const ANSWERS_AT_ONCE: ServerBehaviour = {
  refuses: Option.none(),
  beforeAnswering: () => Effect.void,
  answeredLiteralReferenceOf: (readLiteralReference) => readLiteralReference,
}

/** The server's answer to one request: `answer` as a FHIR JSON body, or a `500` for a kind it refuses. */
const responseOf = (
  request: HttpClientRequest.HttpClientRequest,
  behaviour: ServerBehaviour,
  kind: RequestKind,
  answer: object
): HttpClientResponse.HttpClientResponse =>
  HttpClientResponse.fromWeb(
    request,
    Option.contains(behaviour.refuses, kind)
      ? new Response('{}', { status: 500, headers: { 'content-type': 'application/fhir+json' } })
      : new Response(JSON.stringify(answer), {
          status: 200,
          headers: { 'content-type': 'application/fhir+json' },
        })
  )

/**
 * A server holding `storedResources`, its client layer, and the requests it
 * was sent: `<Type> <identifier tokens>` per search, `<Type> by name` per
 * name-stage search, and `read <urls>` per batch of reads. It treats each
 * request as `behaviour` says.
 */
const inMemoryServer = (
  storedResources: readonly FhirResourceWithId[],
  behaviour: ServerBehaviour
): { readonly layer: Layer.Layer<FhirR4ResourcesHttpApiClient>; readonly requests: string[] } => {
  const requests: string[] = []
  const storedWires = storedResources.map(wireOf)
  const httpClient = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.mapRequest(
      HttpClient.make((request) => {
        const raw =
          request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : ''
        const [, resourceType] = /\/(\w+)\/_search$/u.exec(request.url) ?? []
        const [kind, answer] =
          resourceType === undefined
            ? (() => {
                const urls = batchUrlsOf(raw)
                requests.push(`read ${urls.join(', ')}`)
                return [
                  'read',
                  batchAnswer(storedWires, behaviour.answeredLiteralReferenceOf, urls),
                ] as const
              })()
            : (() => {
                const form = new URLSearchParams(raw)
                requests.push(`${resourceType} ${form.get('identifier') ?? 'by name'}`)
                return ['search', searchAnswer(storedWires, resourceType, form)] as const
              })()
        return Effect.as(
          behaviour.beforeAnswering(kind),
          responseOf(request, behaviour, kind, answer)
        )
      }),
      HttpClientRequest.prependUrl(TEST_ORIGIN)
    )
  )
  return { layer: FhirR4ResourcesHttpApiClient.layer.pipe(Layer.provide(httpClient)), requests }
}

/**
 * `effect` run against a server holding `storedResources`, treating each
 * request as `behaviour` says, and the requests it sent: its exit, so a
 * test can see a failure.
 */
const exitAgainst = async <A, E>(
  effect: Effect.Effect<A, E, FhirR4ResourcesHttpApiClient>,
  storedResources: readonly FhirResourceWithId[],
  behaviour: ServerBehaviour
): Promise<{ readonly exit: Exit.Exit<A, E>; readonly requests: readonly string[] }> => {
  const server = inMemoryServer(storedResources, behaviour)
  const exit = await Effect.runPromiseExit(effect.pipe(Effect.provide(server.layer)))
  return { exit, requests: server.requests }
}

/** `effect` run against a server holding `storedResources` that answers every request at once, and the requests it sent. */
const runAgainst = async <A, E>(
  effect: Effect.Effect<A, E, FhirR4ResourcesHttpApiClient>,
  storedResources: readonly FhirResourceWithId[]
): Promise<{ readonly result: A; readonly requests: readonly string[] }> => {
  const server = inMemoryServer(storedResources, ANSWERS_AT_ONCE)
  const result = await Effect.runPromise(effect.pipe(Effect.provide(server.layer)))
  return { result, requests: server.requests }
}

/** A one-set decode of the test format holding `records`, one section, from {@link PICKED_FILE}. */
const decodedOfRecords = (
  records: readonly DecodedRecord.Type[]
): FormatDecode.Decoded<'har', PickedFile.WithContentHash> => ({
  format: 'har',
  files: [PICKED_FILE],
  fileSets: [
    {
      pickedFiles: [DecodedFileSet.unidentified(PICKED_FILE)],
      sectionedList: SectionedList.make([Section.make('records', records)]),
      notes: [],
    },
  ],
  unreadableFiles: [],
  unreadableFileSets: [],
})

/** A one-set decode of the test format holding `records` under their file-set-scoped keys, from {@link PICKED_FILE}. */
const decodedOf = (
  records: readonly (readonly [string, DetachedResource.Type])[]
): FormatDecode.Decoded<'har', PickedFile.WithContentHash> =>
  decodedOfRecords(
    records.map(([fileSetScopedKey, resource]) => ({
      fileSetScopedKey,
      resource,
      sourceUrl: Option.none(),
    }))
  )

/** Every file-set record of `decoded`'s file sets, a decode of the test format, as Place finishes them (`fileSetsOf`), in plan order. */
const placedFileSetRecordsOf = (
  importer: PlacingFormat,
  decoded: FormatDecode.Decoded<'har', PickedFile.WithContentHash>
): Effect.Effect<readonly FileSetRecord.Type[]> =>
  Effect.map(fileSetsOf(importer, null, decoded), (fileSets) => fileSetRecordsOf({ fileSets }))

export {
  ANSWERS_AT_ONCE,
  fileSetRecordOf,
  decodedOf,
  decodedOfRecords,
  derivedId,
  detached,
  exitAgainst,
  NAMES,
  observationWire,
  PICKED_FILE,
  placedFileSetRecordsOf,
  prescriptionWire,
  runAgainst,
  SOURCE,
  sourceFileFormat,
  stored,
  tyraWire,
}
export type { RequestKind }
