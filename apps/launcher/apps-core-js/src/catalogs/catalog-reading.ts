/**
 * Reading the HALO app catalogs the launcher offers apps from: each
 * catalog's `GET [base]/apps`, decoded with `AppCatalog.Catalog`, or, when
 * that fails, the copy of it this build carries.
 */

import {
  FetchHttpClient,
  HttpClient,
  type HttpClientError,
  HttpClientResponse,
} from '@effect/platform'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CATALOG_PATH } from '@wildflowerhealthio/app-catalog-core-js/location'
import { Data, Effect, Layer, Option, type ParseResult, pipe } from 'effect'

/** A catalog the launcher reads, and the copy of it this build carries, if any. */
interface CatalogSource {
  /** Where the catalog is published, slash-terminated: its apps are `GET [baseUrl]apps`. */
  readonly baseUrl: URL
  /** The catalog as it stood when this build was made, shown when it cannot be read. */
  readonly bundledCatalog: Option.Option<AppCatalog.Catalog>
}

/**
 * Why a catalog could not be read: the request failed or answered other than
 * 2xx, or what it answered is not JSON or not a catalog.
 */
type CatalogReadFailure = HttpClientError.HttpClientError | ParseResult.ParseError

/** What reading one catalog gave. */
type CatalogReading = Data.TaggedEnum<{
  /** The catalog as it answers now. */
  Live: { readonly baseUrl: URL; readonly apps: AppCatalog.Catalog }
  /** The catalog could not be read, so the copy this build carries stands in. */
  Bundled: {
    readonly baseUrl: URL
    readonly apps: AppCatalog.Catalog
    readonly readFailure: CatalogReadFailure
  }
  /** The catalog could not be read, and this build carries no copy of it. */
  Unreadable: { readonly baseUrl: URL; readonly readFailure: CatalogReadFailure }
}>
const CatalogReading = Data.taggedEnum<CatalogReading>()

/**
 * How a catalog is fetched: `fetch` with no credentials, so it carries no
 * cookies, and never the session's bearer, which belongs to the server, not
 * to a catalog on another origin.
 */
const catalogTransport: Layer.Layer<HttpClient.HttpClient> = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { credentials: 'omit' }))
)

/** The catalog published at `baseUrl`, as it answers now. */
const liveCatalogAt = (
  baseUrl: URL
): Effect.Effect<AppCatalog.Catalog, CatalogReadFailure, HttpClient.HttpClient> =>
  HttpClient.get(new URL(CATALOG_PATH, baseUrl)).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(AppCatalog.Catalog))
  )

/** Reads `source`'s catalog, falling back to the copy this build carries of it. */
const readCatalog = ({
  baseUrl,
  bundledCatalog,
}: CatalogSource): Effect.Effect<CatalogReading, never, HttpClient.HttpClient> =>
  liveCatalogAt(baseUrl).pipe(
    Effect.tapError((readFailure) =>
      Effect.logError(`Could not read the catalog at ${baseUrl.href}`, readFailure)
    ),
    Effect.match({
      onSuccess: (apps) => CatalogReading.Live({ baseUrl, apps }),
      onFailure: (readFailure) =>
        pipe(
          bundledCatalog,
          Option.map((apps) => CatalogReading.Bundled({ baseUrl, apps, readFailure })),
          Option.getOrElse(() => CatalogReading.Unreadable({ baseUrl, readFailure }))
        ),
    })
  )

/**
 * Reads every catalog of `catalogSources` at once, each on its own: one that
 * cannot be read gives its bundled copy, or says it is unreadable, and the
 * others are read as usual. In `catalogSources`' order.
 */
const readCatalogs = (
  catalogSources: readonly CatalogSource[]
): Effect.Effect<readonly CatalogReading[], never, HttpClient.HttpClient> =>
  Effect.forEach(catalogSources, readCatalog, { concurrency: 'unbounded' })

export { CatalogReading, catalogTransport, readCatalogs }
export type { CatalogReadFailure, CatalogSource }
