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
  // A catalog already read stays on screen when reading it again fails.
  if (catalogQuery.data !== undefined) return children(catalogQuery.data)
  if (catalogQuery.isPending) return <PageLoading message="Loading the catalog…" />
  return (
    <CatalogReadError
      error={catalogQuery.error}
      retry={() => {
        void catalogQuery.refetch()
      }}
    />
  )
}

export { CatalogRead }
