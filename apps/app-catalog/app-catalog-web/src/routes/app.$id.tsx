import { createFileRoute, Link } from '@tanstack/react-router'
import { PageLoading } from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import type { JSX } from 'react'

import { useServerApps } from '../set-up-apps/set-up-apps.ts'
import { AppDetails } from './-app-details.tsx'
import { CatalogRead } from './-catalog-read.tsx'
import { PageTitle } from './-page-title.tsx'

/** That the catalog lists no app with the id in the URL, with the way to those it does. */
const AppNotListed = (): JSX.Element => (
  <>
    <title>App not found · Wildflower App Catalog</title>
    <PageTitle>App not found</PageTitle>
    <p>
      The catalog doesn’t list an app at this address. It may have been taken out.{' '}
      <Link to="/">See all apps</Link>
    </p>
  </>
)

/** `/app/<id>`: the app the catalog, or the connected server's own, lists under that id. */
function AppPage(): JSX.Element {
  const { id } = Route.useParams()
  const { serverApps, isLoading } = useServerApps()
  return (
    <CatalogRead>
      {(catalog) =>
        Array.findFirst([...catalog, ...serverApps], (app) => app.id === id).pipe(
          Option.map((app) => (
            <>
              <title>{`${app.name} · Wildflower App Catalog`}</title>
              <AppDetails app={app} />
            </>
          )),
          // It may be one of the server's own, which are still on their way.
          Option.getOrElse(() =>
            isLoading ? <PageLoading message="Asking your server…" /> : <AppNotListed />
          )
        )
      }
    </CatalogRead>
  )
}

const Route = createFileRoute('/app/$id')({ component: AppPage })

export { Route }
