import { createRootRoute, Outlet } from '@tanstack/react-router'
import type { JSX } from 'react'

import { CatalogPage } from './-catalog-page.tsx'

/** Every page: the open route inside the catalog's page. */
function CatalogRoot(): JSX.Element {
  return (
    <CatalogPage>
      <Outlet />
    </CatalogPage>
  )
}

/** The root route: the catalog list at `/`. */
const Route = createRootRoute({ component: CatalogRoot })

export { Route }
