import { createFileRoute } from '@tanstack/react-router'
import { type CatalogSource, WILDFLOWER_CATALOG_SOURCE } from '@wildflowerhealthio/apps-core-js'
import { AsyncErrorView, PageHeader, PageLoading } from '@wildflowerhealthio/react-tundraish'
import { Match } from 'effect'
import type { JSX } from 'react'

import { CatalogBrowser } from './-catalog-browser.tsx'
import { useCatalogReadings } from './-catalog-readings-query.ts'

/** The catalogs the launcher offers apps from: Wildflower's App Catalog. */
const LAUNCHER_CATALOG_SOURCES: readonly CatalogSource[] = [WILDFLOWER_CATALOG_SOURCE]

/**
 * `/settings/apps/browse`: the apps the launcher's catalogs list, to search.
 * The catalogs are other origins, read as the page opens rather than by a
 * loader, so the header shows while they arrive.
 */
function BrowseAppsScreen(): JSX.Element {
  const catalogReadingsQuery = useCatalogReadings(LAUNCHER_CATALOG_SOURCES)
  return (
    <>
      <PageHeader title="Browse apps" backHref="/settings/apps" backLabel="Apps" />
      {Match.value(catalogReadingsQuery).pipe(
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
      )}
    </>
  )
}

const Route = createFileRoute('/settings/apps/browse')({
  component: BrowseAppsScreen,
  errorComponent: ({ error }) => <AsyncErrorView error={error} title="Browse apps" />,
})

export { BrowseAppsScreen, Route }
