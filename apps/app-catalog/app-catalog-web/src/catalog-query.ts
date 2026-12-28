import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CATALOG_PATH } from '@wildflowerhealthio/app-catalog-core-js/location'
import { Schema } from 'effect'

const decodeCatalog = Schema.decodeUnknownPromise(AppCatalog.Catalog)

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
  })
}

export { useCatalog }
