import type { TitledAppSectionId } from '@wildflowerhealthio/branding-core'
import { BrandBar } from '@wildflowerhealthio/branding-react'
import type { JSX } from 'react'

import { LoadingLine } from './read-status-lines.tsx'
import { TitledColumn } from './titled-column.tsx'
import styles from './launch-page.module.css'

/**
 * The launch page: the slim `BrandBar` over the loading line an app shows
 * while it connects, with the padding of an app's page. A sign-in leaves from
 * this page and comes back to it or to the app, so on a phone the line keeps its
 * place.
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

/**
 * The launch page of an app with a titled column: the slim `BrandBar` over
 * the app's {@link TitledColumn}, holding the loading line where the app's
 * own connecting line will be. The sign-in comes back to the app, which
 * draws the same column, so the page it arrives on moves nothing.
 */
function TitledLaunchPage({ app }: { readonly app: TitledAppSectionId }): JSX.Element {
  return (
    <>
      <BrandBar />
      <TitledColumn app={app}>
        <LoadingLine />
      </TitledColumn>
    </>
  )
}

export { LaunchPage, TitledLaunchPage }
