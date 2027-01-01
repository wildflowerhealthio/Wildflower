import type { QueryClient } from '@tanstack/react-query'
import { setUpHomeScreen, type StoredHomeScreen } from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'

import type { RunAuthed } from '../router-context.ts'
import { setUpAppsQueryOptions } from '../set-up-apps/set-up-apps-query.ts'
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
  const setUpApps = await queryClient.query({
    ...setUpAppsQueryOptions(runAuthed),
    staleTime: 'static',
  })
  const { storedHomeScreen } = await runAuthed(setUpHomeScreen(setUpApps))
  queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, Option.some(storedHomeScreen))
  return storedHomeScreen
}

export { runFirstRun }
