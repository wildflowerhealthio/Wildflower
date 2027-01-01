import { useQuery } from '@tanstack/react-query'
import { signedInAppCatalogPage } from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX } from 'react'

import { useRunAuthed } from '../router-context.ts'
import styles from './app-catalog-page-link.module.css'

/**
 * "Open the App Catalog" at its own address, opened for the signed-in
 * server, for a page where the App Catalog isn't known to be set up to
 * launch. It signs in to the server itself. Nothing until the address is
 * known.
 */
function AppCatalogPageLink(): JSX.Element | null {
  const runAuthed = useRunAuthed()
  const { data: appCatalogPage } = useQuery({
    queryKey: ['app-catalog-page'],
    queryFn: () => runAuthed(signedInAppCatalogPage),
    staleTime: Infinity,
  })
  return Option.fromNullable(appCatalogPage).pipe(
    Option.map((href) => (
      <a
        key="app-catalog"
        href={href}
        className={cn('button', 'button-2', 'outline', styles['app-catalog-page-link'])}
        rel="noreferrer"
      >
        Open the App Catalog
      </a>
    )),
    Option.getOrNull
  )
}

export { AppCatalogPageLink }
