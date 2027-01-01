import type { QueryClient } from '@tanstack/react-query'
import {
  setUpHomeScreen,
  startNewHomeScreen,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'

import type { RunAuthed } from '../router-context.ts'
import { readSetUpAppsOnPage } from '../set-up-apps/set-up-apps-query.ts'
import { HOME_SCREEN_QUERY_KEY } from './home-screen-query.ts'

/**
 * The first run, from wherever in the page it starts (Home, or a change
 * from Settings with no home screen yet): sets up the home screen
 * (`setUpHomeScreen`) from the apps the page has read as set up, the ones
 * every other part of it shows, and keeps it. The one place the first run
 * happens.
 */
const runFirstRun = async (
  runAuthed: RunAuthed,
  queryClient: QueryClient
): Promise<StoredHomeScreen> => {
  const setUpApps = await readSetUpAppsOnPage(queryClient, runAuthed)
  const { storedHomeScreen } = await runAuthed(setUpHomeScreen(setUpApps))
  queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, Option.some(storedHomeScreen))
  return storedHomeScreen
}

/**
 * Writes over `storedHomeScreen` the home screen a first run writes
 * (`startNewHomeScreen`), of the apps the page has read as set up, and
 * answers it as stored: Home's new start over one it can't show, and
 * Settings' reset.
 */
const runStartNewHomeScreen = async (
  runAuthed: RunAuthed,
  queryClient: QueryClient,
  storedHomeScreen: StoredHomeScreen
): Promise<StoredHomeScreen> => {
  const setUpApps = await readSetUpAppsOnPage(queryClient, runAuthed)
  return runAuthed(startNewHomeScreen(storedHomeScreen, setUpApps))
}

export { runFirstRun, runStartNewHomeScreen }
