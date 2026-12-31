import type { QueryClient } from '@tanstack/react-query'
import {
  catalogTransport,
  setUpHomeScreen,
  type StoredHomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { Effect, Option } from 'effect'

import type { RunAuthed } from '../router-context.ts'
import { HOME_SCREEN_QUERY_KEY } from './home-screen-query.ts'

/**
 * The first run, from wherever in the page it starts (Home, or a change
 * from Browse or Settings with no home screen yet): sets up the home screen
 * (`setUpHomeScreen`) and keeps it. It adds no app to the server. The one
 * place the first run happens.
 */
const runFirstRun = async (
  runAuthed: RunAuthed,
  queryClient: QueryClient
): Promise<StoredHomeScreen> => {
  const { storedHomeScreen } = await runAuthed(
    setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE).pipe(Effect.provide(catalogTransport))
  )
  queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, Option.some(storedHomeScreen))
  return storedHomeScreen
}

export { runFirstRun }
