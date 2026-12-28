import type { QueryClient } from '@tanstack/react-query'
import type { CatalogAppStanding } from '@wildflowerhealthio/apps-core-js'

import type { CatalogEntry } from './catalog-app-changes.ts'

/** Where the page keeps what it has read of where catalog apps stand with the server. */
const CATALOG_APP_STANDINGS = 'catalog-app-standing'

/** The query key of where `entry` stands with the server. */
const catalogAppStandingQueryKey = ({ catalogBaseUrl, app }: CatalogEntry) =>
  [CATALOG_APP_STANDINGS, catalogBaseUrl.href, app.id] as const

/**
 * Keeps `standing` as where `entry` stands, as a registration or deletion
 * of its app answered. Every add and remove of one app goes through here.
 */
const keepStanding = (
  queryClient: QueryClient,
  entry: CatalogEntry,
  standing: CatalogAppStanding
): void => {
  queryClient.setQueryData(catalogAppStandingQueryKey(entry), standing)
}

/**
 * Forgets every standing read so far, after a change to which apps the
 * server holds that answers no single standing (the first run registers
 * several): nothing renders from a standing read before it, and each is
 * read again where it is shown.
 */
const forgetStandings = (queryClient: QueryClient): Promise<void> =>
  queryClient.resetQueries({ queryKey: [CATALOG_APP_STANDINGS] })

export { catalogAppStandingQueryKey, forgetStandings, keepStanding }
