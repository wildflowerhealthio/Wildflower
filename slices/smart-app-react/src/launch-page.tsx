import { BrandBar } from '@wildflowerhealthio/branding-react'
import type { JSX } from 'react'

import { LoadingLine } from './read-status-lines.tsx'
import styles from './launch-page.module.css'

/**
 * The launch page: the slim `BrandBar` over the loading line an app shows
 * while it connects, with the padding of an app's page. The sign-in leaves the
 * page and comes back to the app, so the two read as one wait.
 */
function LaunchPage(): JSX.Element {
  return (
    <>
      <BrandBar />
      <main className={styles['launch-page']}>
        <LoadingLine />
      </main>
    </>
  )
}

export { LaunchPage }
