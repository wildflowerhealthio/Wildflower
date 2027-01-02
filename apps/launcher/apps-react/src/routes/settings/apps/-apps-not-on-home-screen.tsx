import { HomeScreen, launchPageHostOf, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { ItemList, type ItemListItem } from '@wildflowerhealthio/react-tundraish'
import { Array } from 'effect'
import type { JSX } from 'react'

import { AppIcon } from '../../../set-up-apps/app-icon.tsx'
import styles from './-apps-not-on-home-screen.module.css'

/**
 * The apps set up on the server that the home screen doesn't show, each
 * with its logo, name and host, and Add to home screen beneath them;
 * nothing when there are none.
 */
function AppsNotOnHomeScreen({
  appsNotOnHomeScreen,
  isSaving,
  addToHomeScreen,
}: {
  readonly appsNotOnHomeScreen: readonly SetUpApp[]
  /** A change to the home screen is being saved: no Add meanwhile. */
  readonly isSaving: boolean
  readonly addToHomeScreen: (setUpApp: SetUpApp) => void
}): JSX.Element | null {
  return (
    <ItemList
      title="Not on your home screen"
      maxLines={null}
      items={Array.map(appsNotOnHomeScreen, (setUpApp): ItemListItem => ({
        id: HomeScreen.appKeyOf(setUpApp.softwareId),
        leading: <AppIcon logo={setUpApp.logo} name={setUpApp.name} />,
        title: setUpApp.name,
        subtitle: (
          <span className={styles['apps-not-on-home-screen__text']}>
            <span className={styles['apps-not-on-home-screen__host']}>
              {launchPageHostOf(setUpApp)}
            </span>
            <button
              type="button"
              className="button-3 outline"
              aria-label={`Add ${setUpApp.name} to home screen`}
              disabled={isSaving}
              onClick={() => {
                addToHomeScreen(setUpApp)
              }}
            >
              Add to home screen
            </button>
          </span>
        ),
      }))}
    />
  )
}

export { AppsNotOnHomeScreen }
