/**
 * The catalog the signed-in server publishes itself: the apps that belong to
 * that server and make no sense in a public catalog, such as a Wildflower
 * server's docs. HALO names no way to discover a catalog, so a server's is
 * looked for at HALO's own path under its FHIR base, `GET [FHIR base]/apps`.
 */

import type { HttpClient } from '@effect/platform'
import { Effect, Option } from 'effect'

import { type SignedInFhirBase, signedInFhirBaseUrl } from '../signed-in-fhir-base.ts'
import { type CatalogReadFailure, CatalogReading, liveCatalogAt } from './catalog-reading.ts'

/**
 * Whether `readFailure` says the server publishes no catalog: it answered
 * the request with a refusal (4xx). A public catalog refuses nobody, and a
 * server without one may answer a path it doesn't know `401` as well as
 * `404`.
 */
const saysThereIsNoCatalog = (readFailure: CatalogReadFailure): boolean =>
  readFailure._tag === 'ResponseError' &&
  readFailure.reason === 'StatusCode' &&
  readFailure.response.status >= 400 &&
  readFailure.response.status < 500

/**
 * The signed-in server's own catalog, or none when it publishes none. One
 * that should be there but can't be read is `Unreadable`, as any catalog is.
 */
const readServerCatalog: Effect.Effect<
  Option.Option<CatalogReading>,
  never,
  HttpClient.HttpClient | SignedInFhirBase
> = Effect.flatMap(signedInFhirBaseUrl, (fhirBaseUrl) => {
  const baseUrl = new URL(`${fhirBaseUrl}/`)
  return liveCatalogAt(baseUrl).pipe(
    Effect.map((apps) => Option.some(CatalogReading.Live({ baseUrl, apps }))),
    Effect.catchAll((readFailure) =>
      saysThereIsNoCatalog(readFailure)
        ? Effect.succeed(Option.none())
        : Effect.logError(`Could not read the catalog at ${baseUrl.href}`, readFailure).pipe(
            Effect.as(Option.some(CatalogReading.Unreadable({ baseUrl, readFailure })))
          )
    )
  )
})

export { readServerCatalog }
