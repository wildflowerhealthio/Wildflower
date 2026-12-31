import { Array } from 'effect'
import type { JSX } from 'react'

import { useServerApps } from '../set-up-apps/set-up-apps.ts'
import { CatalogListApp } from './-catalog-list.tsx'
import listStyles from './-catalog-list.module.css'
import styles from './-server-apps.module.css'

/** The apps that come with the connected server, above the catalog's; nothing when there are none. */
function ServerApps(): JSX.Element | null {
  const { serverApps } = useServerApps()
  if (Array.isEmptyReadonlyArray(serverApps)) return null
  return (
    <section className={styles['server-apps']} aria-labelledby="server-apps-title">
      <h2 id="server-apps-title" className={styles['server-apps__title']}>
        From your server
      </h2>
      <ul className={listStyles['catalog-list']}>
        {serverApps.map((app) => (
          <CatalogListApp key={app.id} app={app} />
        ))}
      </ul>
    </section>
  )
}

export { ServerApps }
