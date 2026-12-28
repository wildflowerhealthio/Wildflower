import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CATALOG_PATH } from '@wildflowerhealthio/app-catalog-core-js/location'
import { ParseResult, Schema } from 'effect'

const decodeCatalog = Schema.decodeUnknownSync(AppCatalog.Catalog)

/** How many times a failed read is tried again, React Query's default. */
const RETRIES_AFTER_A_FAILED_READ = 3

/**
 * Whether trying the read again could fix `error`: not when the body is not
 * JSON or not a catalog, which the same file would answer again.
 */
const retryCouldFix = (error: Error): boolean =>
  !(error instanceof SyntaxError) && !ParseResult.isParseError(error)

/**
 * The catalog at `catalogPath`, decoded. A response other than a 2xx, or a
 * body that is not a catalog, fails with why.
 */
const fetchCatalog = async (
  catalogPath: string,
  signal: AbortSignal
): Promise<AppCatalog.Catalog> => {
  const response = await fetch(catalogPath, { signal })
  if (!response.ok) {
    throw new Error(`GET ${catalogPath} answered ${response.status} ${response.statusText}`)
  }
  return decodeCatalog(await response.json())
}

/**
 * The catalog this site publishes, read from `apps` under the directory the
 * page is served from, as any HALO client reads it: a PR preview reads its
 * own copy.
 */
const useCatalog = (): UseQueryResult<AppCatalog.Catalog> => {
  const { basepath } = useRouter()
  const catalogPath = `${basepath}${CATALOG_PATH}`
  return useQuery({
    queryKey: ['catalog', catalogPath],
    queryFn: ({ signal }) => fetchCatalog(catalogPath, signal),
    retry: (failureCount, error) =>
      retryCouldFix(error) && failureCount < RETRIES_AFTER_A_FAILED_READ,
  })
}

export { useCatalog }
