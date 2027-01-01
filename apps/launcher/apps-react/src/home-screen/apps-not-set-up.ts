import {
  type HomeScreen,
  type SetUpApp,
  withoutAppsNotSetUp,
} from '@wildflowerhealthio/apps-core-js'
import { useEffect, useRef } from 'react'

import { useHomeScreenChanges } from './home-screen-changes.ts'

/**
 * Takes the apps that aren't among `setUpApps` off the home screen, once
 * for each read of the server's list of clients that finds any
 * (`withoutAppsNotSetUp`), through the page's one queue of changes, over
 * the version read. `setUpApps` is only ever a read that succeeded, so a
 * read that fails takes nothing off. A change that isn't saved is left to
 * the next read; it is the launcher's own tidying, so no page says so.
 */
const useAppsNotSetUpTakenOff = (
  homeScreen: HomeScreen.Type,
  setUpApps: readonly SetUpApp[]
): void => {
  const { changeHomeScreen } = useHomeScreenChanges()
  const holdsAppsNotSetUp = withoutAppsNotSetUp(homeScreen, setUpApps) !== homeScreen
  const tookOffFor = useRef<readonly SetUpApp[] | null>(null)
  useEffect(() => {
    if (!holdsAppsNotSetUp || tookOffFor.current === setUpApps) return
    tookOffFor.current = setUpApps
    changeHomeScreen((current) => withoutAppsNotSetUp(current, setUpApps))
  }, [holdsAppsNotSetUp, setUpApps, changeHomeScreen])
}

export { useAppsNotSetUpTakenOff }
