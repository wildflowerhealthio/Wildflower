import { createFileRoute } from '@tanstack/react-router'
import { AsyncErrorView, PageHeader, PageLoading } from '@wildflowerhealthio/react-tundraish'
import { Match } from 'effect'
import type { JSX } from 'react'

import { useCatalogReadings } from '../../../catalog-apps/catalog-readings-query.ts'
import { LAUNCHER_CATALOG_SOURCES } from '../../../catalog-apps/catalog-sources.ts'
import { ServerNeedsUpdate } from '../../../home-screen/server-needs-update.tsx'
import { useServerHasWhatTheLauncherNeeds } from '../../../server-support-query.ts'
import { CatalogBrowser } from './-catalog-browser.tsx'

/**
 * The catalogs' apps, once the server is known to have what the launcher
 * needs: each row reads where its app stands on the server, so a server
 * without it gets one state saying so, and no row is shown or read.
 */
function CatalogsOnServer(): JSX.Element {
  const serverSupport = useServerHasWhatTheLauncherNeeds()
  const catalogReadingsQuery = useCatalogReadings(LAUNCHER_CATALOG_SOURCES)
  return Match.value(serverSupport).pipe(
    Match.when({ status: 'pending' }, () => <PageLoading message="Checking your server…" />),
    Match.when({ status: 'error' }, ({ error }) => <AsyncErrorView error={error} />),
    Match.when({ status: 'success', data: false }, () => <ServerNeedsUpdate />),
    Match.orElse(() =>
      Match.value(catalogReadingsQuery).pipe(
        Match.when({ status: 'pending' }, () => (
          <PageLoading message="Getting the list of apps…" />
        )),
        Match.when({ status: 'error' }, ({ error }) => <AsyncErrorView error={error} />),
        Match.when({ status: 'success' }, ({ data: catalogReadings, isFetching, refetch }) => (
          <CatalogBrowser
            catalogReadings={catalogReadings}
            isReading={isFetching}
            readAgain={() => {
              void refetch()
            }}
          />
        )),
        Match.exhaustive
      )
    )
  )
}

/**
 * `/settings/apps/browse`: the apps the launcher's catalogs list, to search.
 * The catalogs are other origins, read as the page opens rather than by a
 * loader, so the header shows while they arrive.
 */
function BrowseAppsScreen(): JSX.Element {
  return (
    <>
      <PageHeader title="Browse apps" backHref="/settings/apps" backLabel="Apps" />
      <CatalogsOnServer />
    </>
  )
}

const Route = createFileRoute('/settings/apps/browse')({
  component: BrowseAppsScreen,
  errorComponent: ({ error }) => <AsyncErrorView error={error} title="Browse apps" />,
})

export { BrowseAppsScreen, Route }
