import { Link } from '@tanstack/react-router'
import {
  findSetUpApp,
  HomeScreen,
  SERVER_CATALOG_SOFTWARE_IDS,
  type SetUpApp,
} from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX } from 'react'

import { AppCatalogPageLink } from '../../../set-up-apps/app-catalog-page-link.tsx'
import styles from './-app-catalog-note.module.css'

/**
 * Where apps are added to the server: the App Catalog, opened like any app
 * through Home's launch route when it is known to be set up, or else at its
 * own address, opened for this server.
 */
function AppCatalogNote({
  setUpApps,
}: {
  readonly setUpApps: Option.Option<readonly SetUpApp[]>
}): JSX.Element {
  return (
    <div className={styles['app-catalog-note']}>
      {Option.flatMap(setUpApps, (readSetUpApps) =>
        findSetUpApp(readSetUpApps, SERVER_CATALOG_SOFTWARE_IDS.appCatalog)
      ).pipe(
        Option.map(({ softwareId }) => (
          <>
            <p key="note" className="text-body-3">
              Apps are added to your server, and removed, in the App Catalog.
            </p>
            <Link
              key="open"
              to="/home/launch/$id"
              params={{ id: HomeScreen.appKeyOf(softwareId) }}
              className={cn('button', 'button-2', 'outline')}
              rel="nofollow noreferrer"
            >
              Open the App Catalog
            </Link>
          </>
        )),
        Option.getOrElse(() => (
          <>
            <p key="note" className="text-body-3">
              Apps are added to your server in the App Catalog.
            </p>
            <AppCatalogPageLink key="open" />
          </>
        ))
      )}
    </div>
  )
}

export { AppCatalogNote }
