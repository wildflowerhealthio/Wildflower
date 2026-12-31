import { createFileRoute, Link } from '@tanstack/react-router'
import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { ErrorBanner, PageLoading } from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import type { JSX } from 'react'

import { useServerConnection } from '../server-session/server-connection.ts'
import { useServerApps } from '../set-up-apps/set-up-apps.ts'
import { AppDetails } from './-app-details.tsx'
import { CatalogRead } from './-catalog-read.tsx'
import { ConnectServerButton } from './-connect-server.tsx'
import { PageTitle } from './-page-title.tsx'
import { ServerAppsUnread } from './-server-apps.tsx'
import { problemTextOf } from './-server-line.tsx'

/**
 * That the catalog lists no app with the id in the URL, with the way to those
 * it does. With no server connected the app may be one that comes with the
 * reader's server, so it says why a sign-in failed, if one did, and offers to
 * connect.
 */
function AppNotListed(): JSX.Element {
  const { connection } = useServerConnection()
  return (
    <>
      <title>App not found · Wildflower App Catalog</title>
      <PageTitle>App not found</PageTitle>
      <p>
        The catalog doesn’t list an app at this address. It may have been taken out.{' '}
        <Link to="/">See all apps</Link>
      </p>
      {connection._tag === 'NotConnected' ? (
        <>
          <ErrorBanner
            error={Option.getOrNull(Option.map(connection.signInProblem, problemTextOf))}
          />
          <p>
            If it came with your server,{' '}
            <ConnectServerButton inline>connect your server</ConnectServerButton> to see it.
          </p>
        </>
      ) : null}
    </>
  )
}

/**
 * An id the public catalog doesn't list: one of the connected server's own
 * apps, once they are read, or no app at all.
 */
function AppFromServer({ id }: { readonly id: string }): JSX.Element {
  const { data: serverApps, isLoading, isError, refetch } = useServerApps()
  if (isLoading) return <PageLoading message="Asking your server…" />
  return Array.findFirst(serverApps ?? [], (app) => app.id === id).pipe(
    Option.map((app) => <ListedAppPage key={app.id} app={app} />),
    Option.getOrElse(() => (isError ? <ServerAppsUnread retry={refetch} /> : <AppNotListed />))
  )
}

const ListedAppPage = ({ app }: { readonly app: AppCatalog.App }): JSX.Element => (
  <>
    <title>{`${app.name} · Wildflower App Catalog`}</title>
    <AppDetails app={app} />
  </>
)

/** `/app/<id>`: the app the catalog, or the connected server's own, lists under that id. */
function AppPage(): JSX.Element {
  const { id } = Route.useParams()
  return (
    <CatalogRead>
      {(catalog) =>
        Array.findFirst(catalog, (app) => app.id === id).pipe(
          Option.map((app) => <ListedAppPage key={app.id} app={app} />),
          Option.getOrElse(() => <AppFromServer id={id} />)
        )
      }
    </CatalogRead>
  )
}

const Route = createFileRoute('/app/$id')({ component: AppPage })

export { Route }
