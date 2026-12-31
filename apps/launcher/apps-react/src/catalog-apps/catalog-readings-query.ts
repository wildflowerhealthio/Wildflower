import {
  queryOptions,
  useQuery,
  type UseQueryResult,
  type UseSuspenseQueryOptions,
} from '@tanstack/react-query'
import {
  type CatalogReading,
  catalogTransport,
  readLauncherCatalogs,
} from '@wildflowerhealthio/apps-core-js'
import { Effect } from 'effect'

import { type RunAuthed, useRunAuthed } from '../router-context.ts'

/** The launcher's catalogs' query key: every page that shows an app reads one cache entry. */
const CATALOG_READINGS_QUERY_KEY = ['catalogs'] as const

/**
 * Each of the launcher's catalogs (`readLauncherCatalogs`), read over
 * `catalogTransport`, never the session's server transport: `runAuthed`
 * gives only which server's own catalog to read. The read never fails: a
 * catalog that cannot be read says so in its reading, so there is nothing to
 * retry. Shared by the route loaders that read them ahead and the pages that
 * show them.
 */
const catalogReadingsQueryOptions = (
  runAuthed: RunAuthed
): UseSuspenseQueryOptions<
  readonly CatalogReading[],
  Error,
  readonly CatalogReading[],
  typeof CATALOG_READINGS_QUERY_KEY
> =>
  queryOptions({
    queryKey: CATALOG_READINGS_QUERY_KEY,
    queryFn: () => runAuthed(readLauncherCatalogs.pipe(Effect.provide(catalogTransport))),
  })

/** Each of the launcher's catalogs, as {@link catalogReadingsQueryOptions} reads them. */
const useCatalogReadings = (): UseQueryResult<readonly CatalogReading[]> =>
  useQuery(catalogReadingsQueryOptions(useRunAuthed()))

export { CATALOG_READINGS_QUERY_KEY, catalogReadingsQueryOptions, useCatalogReadings }
