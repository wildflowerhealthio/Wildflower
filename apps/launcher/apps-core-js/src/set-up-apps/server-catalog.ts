/**
 * The signed-in server's own HALO catalog, `GET <FHIR base>/apps`: the apps
 * that come with a Wildflower server. The launcher reads it for which of
 * them a first run puts on the home screen, and in what order, and for the
 * entries of those Settings offers to restore once removed.
 */

import {
  FetchHttpClient,
  HttpClient,
  type HttpClientError,
  HttpClientResponse,
} from '@effect/platform'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Effect, Layer, type ParseResult, Schema } from 'effect'

import { type SignedInFhirBase, signedInFhirBaseUrl } from '../signed-in-fhir-base.ts'

/**
 * The `softwareId`s of the apps a Wildflower server's own catalog lists,
 * each its entry's `id` there (`wildflower-server-rust/catalog/apps.json`).
 */
const SERVER_CATALOG_SOFTWARE_IDS = {
  appCatalog: '06aca74c-62ff-491a-a66f-400c23e5e945',
  serverDocs: '36a8d5fb-cb9e-4353-b0b8-42d98632216a',
} as const

/** The server's catalog, read for its entries' ids alone, in its order. */
const LooseServerCatalog = Schema.Array(Schema.Struct({ id: Schema.NonEmptyTrimmedString }))

/**
 * How the server's catalog is fetched, as the App Catalog fetches it: a
 * CORS simple request, since `GET /apps` is public. `fetch` with no
 * credentials, so no cookies and never the session's bearer, and no headers
 * at all, so not the `traceparent` and `b3` headers `HttpClient` propagates
 * from every request's span by default.
 */
const serverCatalogTransport: Layer.Layer<HttpClient.HttpClient> = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, HttpClient.withTracerPropagation(false))
).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials: 'omit' }))
)

/** Why the server's catalog could not be read: the request, or an answer that is no catalog. */
type ServerCatalogReadFailure = HttpClientError.HttpClientError | ParseResult.ParseError

/**
 * The signed-in server's own catalog, decoded by `catalog`: empty from a
 * server that serves none (`404`).
 */
const readServerCatalogAs = <A, I>(
  catalog: Schema.Schema<readonly A[], I>
): Effect.Effect<readonly A[], ServerCatalogReadFailure, SignedInFhirBase> =>
  Effect.flatMap(signedInFhirBaseUrl, (fhirBaseUrl) =>
    HttpClient.get(`${fhirBaseUrl}/apps`).pipe(
      Effect.flatMap((response) =>
        response.status === 404
          ? Effect.succeed([])
          : HttpClientResponse.filterStatusOk(response).pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(catalog))
            )
      ),
      Effect.provide(serverCatalogTransport)
    )
  )

/**
 * The `softwareId`s the signed-in server's own catalog lists, in its order:
 * none from a server that serves no catalog (`404`).
 */
const readServerCatalogSoftwareIds: Effect.Effect<
  readonly string[],
  ServerCatalogReadFailure,
  SignedInFhirBase
> = Effect.map(
  readServerCatalogAs(LooseServerCatalog),
  Array.map(({ id }) => id)
)

/**
 * The signed-in server's own catalog, each entry whole, as the App Catalog
 * reads it: none from a server that serves no catalog (`404`).
 */
const readServerCatalog: Effect.Effect<
  AppCatalog.Catalog,
  ServerCatalogReadFailure,
  SignedInFhirBase
> = readServerCatalogAs(AppCatalog.Catalog)

export { readServerCatalog, readServerCatalogSoftwareIds, SERVER_CATALOG_SOFTWARE_IDS }
export type { ServerCatalogReadFailure }
