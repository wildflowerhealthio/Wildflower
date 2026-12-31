import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Array } from 'effect'
import type { JSX } from 'react'

import { type IsAppSetUp, useServerApps } from '../set-up-apps/set-up-apps.ts'
import { CatalogListApp } from './-catalog-list.tsx'
import listStyles from './-catalog-list.module.css'
import styles from './-server-apps.module.css'

/** Props for {@link ServerAppsUnread}. */
interface ServerAppsUnreadProps {
  /** Handed down rather than read here: mounting a second reader of a failed query starts it again. */
  readonly retry: () => unknown
}

/** That the apps that come with the server couldn't be read, with another try. */
const ServerAppsUnread = ({ retry }: ServerAppsUnreadProps): JSX.Element => (
  <p role="alert">
    Couldn’t read the apps that come with your server.{' '}
    <LinkButton
      onClick={() => {
        void retry()
      }}
    >
      Try again
    </LinkButton>
  </p>
)

/** The apps that come with the connected server, above the catalog's; nothing when there are none. */
function ServerApps({ isAppSetUp }: { readonly isAppSetUp: IsAppSetUp }): JSX.Element | null {
  const { data: serverApps, isError, refetch } = useServerApps()
  if (serverApps === undefined) return isError ? <ServerAppsUnread retry={refetch} /> : null
  if (Array.isEmptyReadonlyArray(serverApps)) return null
  return (
    <section className={styles['server-apps']} aria-labelledby="server-apps-title">
      <h2 id="server-apps-title" className={styles['server-apps__title']}>
        From your server
      </h2>
      <ul className={listStyles['catalog-list']}>
        {serverApps.map((app) => (
          <CatalogListApp key={app.id} app={app} isSetUp={isAppSetUp(app)} />
        ))}
      </ul>
    </section>
  )
}

export { ServerApps, ServerAppsUnread }
