import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { PageLoading } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { useCatalog } from '../catalog-query.ts'
import { CatalogReadError } from './-catalog-read-error.tsx'

/** Props for {@link CatalogRead}. */
interface CatalogReadProps {
  /** What to show of the catalog once it has loaded. */
  readonly children: (catalog: AppCatalog.Catalog) => JSX.Element
}

/**
 * The catalog once it has loaded, as `children` shows it; until then, that
 * it is loading, or why it could not be read.
 */
function CatalogRead({ children }: CatalogReadProps): JSX.Element {
  const catalogQuery = useCatalog()
  if (catalogQuery.isPending) return <PageLoading message="Loading the catalog…" />
  if (catalogQuery.isError) {
    return (
      <CatalogReadError
        error={catalogQuery.error}
        retry={() => {
          void catalogQuery.refetch()
        }}
      />
    )
  }
  return children(catalogQuery.data)
}

export { CatalogRead }
