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
import { Data, Effect, Layer, Option, type ParseResult, Schema } from 'effect'

/** A catalog the launcher reads, and the copy of it this build carries, if any. */
interface CatalogSource {
  /** Where the catalog is published, slash-terminated: its apps are `GET [baseUrl]apps`. */
  readonly baseUrl: URL
  /**
   * The catalog as it stood when this build was made, undecoded, shown when
   * the catalog cannot be read. Decoded only then, so a copy the schema
   * refuses makes this catalog unreadable rather than failing at import.
   */
  readonly bundledCatalogJson: Option.Option<unknown>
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
 * How a catalog is fetched: a CORS simple request, so a static host that
 * refuses preflights (GitHub Pages answers `OPTIONS` with 405) still answers.
 * `fetch` with no credentials, so no cookies and never the session's bearer,
 * which belongs to the server, not to a catalog on another origin; and no
 * headers at all, so not the `traceparent` and `b3` headers `HttpClient`
 * propagates from every request's span by default.
 */
const catalogTransport: Layer.Layer<HttpClient.HttpClient> = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, HttpClient.withTracerPropagation(false))
).pipe(
  Layer.provide(FetchHttpClient.layer),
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

const decodeCatalog = Schema.decodeUnknown(AppCatalog.Catalog)

/**
 * What stands in for the catalog at `baseUrl`, which could not be read for
 * `readFailure`: its bundled copy, or, when it has none or the copy does not
 * decode, nothing.
 */
const fallbackReadingOf = (
  baseUrl: URL,
  bundledCatalogJson: Option.Option<unknown>,
  readFailure: CatalogReadFailure
): Effect.Effect<CatalogReading> =>
  Option.match(bundledCatalogJson, {
    onNone: () => Effect.succeed(CatalogReading.Unreadable({ baseUrl, readFailure })),
    onSome: (catalogJson) =>
      decodeCatalog(catalogJson).pipe(
        Effect.tapError((bundledDecodeFailure) =>
          Effect.logError(
            `The bundled copy of the catalog at ${baseUrl.href} does not decode`,
            bundledDecodeFailure
          )
        ),
        Effect.match({
          onSuccess: (apps) => CatalogReading.Bundled({ baseUrl, apps, readFailure }),
          onFailure: () => CatalogReading.Unreadable({ baseUrl, readFailure }),
        })
      ),
  })

/** Reads `source`'s catalog, falling back to the copy this build carries of it. */
const readCatalog = ({
  baseUrl,
  bundledCatalogJson,
}: CatalogSource): Effect.Effect<CatalogReading, never, HttpClient.HttpClient> =>
  liveCatalogAt(baseUrl).pipe(
    Effect.tapError((readFailure) =>
      Effect.logError(`Could not read the catalog at ${baseUrl.href}`, readFailure)
    ),
    Effect.map((apps) => CatalogReading.Live({ baseUrl, apps })),
    Effect.catchAll((readFailure) => fallbackReadingOf(baseUrl, bundledCatalogJson, readFailure))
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
