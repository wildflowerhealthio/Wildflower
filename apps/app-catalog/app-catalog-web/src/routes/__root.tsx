import { createRootRoute, Outlet, retainSearchParams } from '@tanstack/react-router'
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
interface RootSearch {
  readonly iss?: string | undefined
}

/**
 * The server `search` names. Anything that isn't one text, such as the number
 * the router reads `?iss=1` as, names none, so a mistyped link still opens.
 */
const validateRootSearch = ({ iss }: Record<string, unknown>): RootSearch =>
  typeof iss === 'string' ? { iss } : {}

/** The root route: the catalog list at `/`. */
const Route = createRootRoute({
  validateSearch: validateRootSearch,
  search: { middlewares: [retainSearchParams<RootSearch>(['iss'])] },
  component: CatalogRoot,
})

export { Route }
