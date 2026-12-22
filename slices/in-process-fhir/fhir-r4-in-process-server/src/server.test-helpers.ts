/**
 * Driving a server in a test: one held at a fixed base, on a test clock and
 * a seeded `Random`, and requests shaped as `fhir-r4`'s clients send them.
 *
 * @packageDocumentation
 */
import { Bundle } from '@wildflowerhealthio/fhir-r4/data-types'
import { Effect, Option, Random, Schema, TestContext } from 'effect'

import {
  type FhirRequest,
  type FhirResponse,
  RequestBody,
  Server,
  StoredResource,
} from './index.ts'

/** The base every test server answers under. */
const BASE_URL = new URL('https://fhir.example/r4')

/**
 * What `use` makes of a server holding `seedResources`, on a test clock
 * standing at the epoch until `use` moves it, with new ids from a `Random`
 * seeded by `seed`.
 */
const runOnServer = <A>(
  seedResources: readonly StoredResource.IdentifiedResource[],
  use: (server: Server.Type) => Effect.Effect<A>,
  seed: unknown = 'seed'
): Promise<A> =>
  Effect.runPromise(
    Server.make({ baseUrl: BASE_URL, seedResources }).pipe(
      Effect.flatMap(use),
      Effect.withRandom(Random.make(seed)),
      Effect.provide(TestContext.TestContext)
    )
  )

/** `json`, a resource with an id as a client writes it, decoded as the server reads one. */
const identified: (json: {
  readonly resourceType: string
  readonly id: string
  readonly [field: string]: unknown
}) => StoredResource.IdentifiedResource = Schema.decodeUnknownSync(
  StoredResource.IdentifiedResource
)

/** A `GET` of `target`: a read, or a search. */
const getRequest = (target: string): FhirRequest => ({
  method: 'GET',
  target,
  ifMatch: Option.none(),
  body: Option.none(),
})

/** `PUT <Type>/<id>` of `resource`, as `ResourceWrite.update` sends it when given `ifMatch`. */
const putRequest = (
  resource: StoredResource.IdentifiedResource,
  ifMatch: Option.Option<string> = Option.none()
): FhirRequest => ({
  method: 'PUT',
  target: `${resource.resourceType}/${resource.id}`,
  ifMatch,
  body: Option.some(RequestBody.Json({ json: resource })),
})

/** `POST <Type>` of `resource`, as `ResourceWrite.create` sends it. */
const postRequest = (resource: StoredResource.SubmittedResource): FhirRequest => ({
  method: 'POST',
  target: resource.resourceType,
  ifMatch: Option.none(),
  body: Option.some(RequestBody.Json({ json: resource })),
})

/** `POST <Type>/_search` with `parameters` as its form, as the typed client's `Search` sends it. */
const searchFormRequest = (
  resourceType: string,
  parameters: ReadonlyArray<readonly [string, string]>
): FhirRequest => ({
  method: 'POST',
  target: `${resourceType}/_search`,
  ifMatch: Option.none(),
  body: Option.some(
    RequestBody.Form({
      parameters: new URLSearchParams(parameters.map(([name, value]) => [name, value])),
    })
  ),
})

/** One entry of a Bundle `POST`ed to the base: its request, and its resource for a write. */
interface SubmittedEntry {
  readonly request: { readonly method: string; readonly url: string; readonly ifMatch?: string }
  readonly resource?: unknown
}

/** A `type` Bundle of `entries` `POST`ed to the base, as `persistBatchBundle`, `readInBatch` and `searchInBatch` send one. */
const bundleRequest = (
  type: 'batch' | 'transaction',
  entries: readonly SubmittedEntry[]
): FhirRequest => ({
  method: 'POST',
  target: '',
  ifMatch: Option.none(),
  body: Option.some(RequestBody.Json({ json: { resourceType: 'Bundle', type, entry: entries } })),
})

/** `request` as the Bundle entry that makes it. */
const submittedEntryOf = (request: FhirRequest): SubmittedEntry => ({
  request: {
    method: request.method,
    url: request.target,
    ...Option.match(request.ifMatch, { onNone: () => ({}), onSome: (ifMatch) => ({ ifMatch }) }),
  },
  ...Option.match(request.body, {
    onNone: () => ({}),
    onSome: RequestBody.$match({
      Json: ({ json }) => ({ resource: json }),
      Form: () => ({}),
    }),
  }),
})

const decodeBundle = Schema.decodeUnknownSync(Bundle.Schema(Schema.Unknown))

/** `response`'s body, decoded as a client decodes a Bundle. */
const bundleOf = (response: FhirResponse): Bundle.BundleValue<unknown> =>
  decodeBundle(response.body)

/** The part of a resource a test keys it by. */
const KeyedResource = Schema.Struct({ resourceType: Schema.String, id: Schema.String })

/** The ids of the resources `response`'s searchset matched, in its order. */
const matchedIdsOf = (response: FhirResponse): readonly string[] =>
  bundleOf(response).entry.map(
    ({ resource }) => Schema.decodeUnknownSync(KeyedResource)(resource).id
  )

const decodeOperationOutcome = Schema.decodeUnknownSync(Bundle.OperationOutcomeSchema)

/** The code and diagnostics of the one issue `response`'s OperationOutcome carries. */
const issueOf = (
  response: FhirResponse
): { readonly code: string | undefined; readonly diagnostics: string | null | undefined } => {
  const [issue] = decodeOperationOutcome(response.body).issue
  return { code: issue?.code, diagnostics: issue?.diagnostics }
}

/** The code of the one issue `response`'s OperationOutcome carries. */
const issueCodeOf = (response: FhirResponse): string | undefined => issueOf(response).code

export {
  BASE_URL,
  bundleOf,
  bundleRequest,
  getRequest,
  identified,
  issueCodeOf,
  issueOf,
  matchedIdsOf,
  postRequest,
  putRequest,
  runOnServer,
  searchFormRequest,
  type SubmittedEntry,
  submittedEntryOf,
}
