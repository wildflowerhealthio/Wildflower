import {
  queryOptions,
  useQuery,
  type UseQueryResult,
  type UseSuspenseQueryOptions,
} from '@tanstack/react-query'
import {
  type CatalogReading,
  type CatalogSource,
  catalogTransport,
  readCatalogs,
} from '@wildflowerhealthio/apps-core-js'
import { Effect } from 'effect'

/**
 * Each catalog of `catalogSources`, read live or from its bundled copy, over
 * `catalogTransport`, never the session's server transport. The read never
 * fails: a catalog that cannot be read says so in its reading, so there is
 * nothing to retry. Shared by a route loader that reads them ahead and the
 * pages that show them.
 */
const catalogReadingsQueryOptions = (
  catalogSources: readonly CatalogSource[]
): UseSuspenseQueryOptions<readonly CatalogReading[], Error, readonly CatalogReading[], string[]> =>
  queryOptions({
    queryKey: ['catalogs', ...catalogSources.map(({ baseUrl }) => baseUrl.href)],
    queryFn: ({ signal }): Promise<readonly CatalogReading[]> =>
      Effect.runPromise(readCatalogs(catalogSources).pipe(Effect.provide(catalogTransport)), {
        signal,
      }),
  })

/** Each catalog of `catalogSources`, as {@link catalogReadingsQueryOptions} reads them. */
const useCatalogReadings = (
  catalogSources: readonly CatalogSource[]
): UseQueryResult<readonly CatalogReading[]> =>
  useQuery(catalogReadingsQueryOptions(catalogSources))

export { catalogReadingsQueryOptions, useCatalogReadings }
