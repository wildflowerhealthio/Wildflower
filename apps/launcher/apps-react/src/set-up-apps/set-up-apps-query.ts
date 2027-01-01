import {
  type QueryClient,
  queryOptions,
  useSuspenseQuery,
  type UseSuspenseQueryOptions,
  type UseSuspenseQueryResult,
} from '@tanstack/react-query'
import { readSetUpApps, type SetUpApp } from '@wildflowerhealthio/apps-core-js'

import { type RunAuthed, useRunAuthed } from '../router-context.ts'
import { serverSupportQueryOptions } from '../server-support-query.ts'

/** The query key of the apps set up on the signed-in server: every page that shows apps reads one cache entry. */
const SET_UP_APPS_QUERY_KEY = ['set-up-apps'] as const

/**
 * The apps set up on the signed-in server (`readSetUpApps`), shared by the
 * loaders that read them ahead and the pages that show them. Stale as soon
 * as read, so a page that shows them reads them again when it mounts and
 * whenever the window regains focus: apps are added and removed in the App
 * Catalog, in another tab.
 */
const setUpAppsQueryOptions = (
  runAuthed: RunAuthed
): UseSuspenseQueryOptions<
  readonly SetUpApp[],
  Error,
  readonly SetUpApp[],
  typeof SET_UP_APPS_QUERY_KEY
> =>
  queryOptions({
    queryKey: SET_UP_APPS_QUERY_KEY,
    queryFn: () => runAuthed(readSetUpApps),
    staleTime: 0,
  })

/** The apps set up on the signed-in server, from the cache a loader has filled. */
const useSetUpApps = (): UseSuspenseQueryResult<readonly SetUpApp[]> =>
  useSuspenseQuery(setUpAppsQueryOptions(useRunAuthed()))

/**
 * For a route's loader: whether the signed-in server has what the launcher
 * needs, then, unless it is known not to, the apps set up on it. A server
 * known to need an update is read nothing of its apps, so its page shows
 * that it needs one. One that can't be asked is read as before.
 */
const readSetUpAppsUnlessServerNeedsUpdate = async (
  queryClient: QueryClient,
  runAuthed: RunAuthed
): Promise<void> => {
  const serverHasWhatTheLauncherNeeds = await queryClient
    .query(serverSupportQueryOptions(runAuthed))
    .then(
      (hasIt): boolean | undefined => hasIt,
      () => undefined
    )
  if (serverHasWhatTheLauncherNeeds === false) return
  await queryClient.query({ ...setUpAppsQueryOptions(runAuthed), staleTime: 'static' })
}

export {
  readSetUpAppsUnlessServerNeedsUpdate,
  SET_UP_APPS_QUERY_KEY,
  setUpAppsQueryOptions,
  useSetUpApps,
}
