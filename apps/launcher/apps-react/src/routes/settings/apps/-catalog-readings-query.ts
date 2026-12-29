import { useQuery, type UseQueryResult } from '@tanstack/react-query'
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
 * nothing to retry.
 */
const useCatalogReadings = (
  catalogSources: readonly CatalogSource[]
): UseQueryResult<readonly CatalogReading[]> =>
  useQuery({
    queryKey: ['catalogs', ...catalogSources.map(({ baseUrl }) => baseUrl.href)],
    queryFn: ({ signal }) =>
      Effect.runPromise(readCatalogs(catalogSources).pipe(Effect.provide(catalogTransport)), {
        signal,
      }),
  })

export { useCatalogReadings }
