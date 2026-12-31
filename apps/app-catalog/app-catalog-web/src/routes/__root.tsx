import { createRootRoute, Outlet, retainSearchParams } from '@tanstack/react-router'
import { Schema } from 'effect'
import type { JSX } from 'react'

import { CatalogPage } from './-catalog-page.tsx'
import { FiltersOpenProvider } from './-filters-open.tsx'

/** Every page: the open route inside the catalog's page. */
function CatalogRoot(): JSX.Element {
  return (
    <CatalogPage>
      <FiltersOpenProvider>
        <Outlet />
      </FiltersOpenProvider>
    </CatalogPage>
  )
}

/**
 * What every page of the catalog keeps in its URL: the server it is signed in
 * to, so a reload signs in to it again.
 */
const RootSearch = Schema.Struct({ iss: Schema.optional(Schema.String) })

/** The root route: the catalog list at `/`. */
const Route = createRootRoute({
  validateSearch: Schema.standardSchemaV1(RootSearch),
  search: { middlewares: [retainSearchParams<typeof RootSearch.Type>(['iss'])] },
  component: CatalogRoot,
})

export { Route }
