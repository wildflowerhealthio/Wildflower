/**
 * The catalogs the launcher offers apps from, and finds the home screen's
 * catalog apps in: Wildflower's App Catalog, then the signed-in server's own.
 */

import type { HttpClient } from '@effect/platform'
import { Array, Effect } from 'effect'

import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import { type CatalogReading, readCatalog } from './catalog-reading.ts'
import { readServerCatalog } from './server-catalog.ts'
import { WILDFLOWER_CATALOG_SOURCE } from './wildflower-catalog.ts'

/**
 * Reads the launcher's catalogs at once, each on its own: one that can't be
 * read says so in its reading, and a server that publishes no catalog adds
 * none.
 */
const readLauncherCatalogs: Effect.Effect<
  readonly CatalogReading[],
  never,
  HttpClient.HttpClient | SignedInFhirBase
> = Effect.zipWith(
  readCatalog(WILDFLOWER_CATALOG_SOURCE),
  readServerCatalog,
  (wildflowerReading, serverReading) =>
    Array.appendAll([wildflowerReading], Array.fromOption(serverReading)),
  { concurrent: true }
)

export { readLauncherCatalogs }
