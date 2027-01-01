import {
  queryOptions,
  useSuspenseQuery,
  type UseSuspenseQueryOptions,
  type UseSuspenseQueryResult,
} from '@tanstack/react-query'
import { readSetUpApps, type SetUpApp } from '@wildflowerhealthio/apps-core-js'

import { type RunAuthed, useRunAuthed } from '../router-context.ts'

/** The query key of the apps set up on the signed-in server: every page that shows apps reads one cache entry. */
const SET_UP_APPS_QUERY_KEY = ['set-up-apps'] as const

/**
 * The apps set up on the signed-in server (`readSetUpApps`), shared by the
 * loaders that read them ahead and the pages that show them. Read again
 * whenever the window regains focus, since apps are added and removed in
 * the App Catalog, in another tab.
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
  })

/** The apps set up on the signed-in server, from the cache a loader has filled. */
const useSetUpApps = (): UseSuspenseQueryResult<readonly SetUpApp[]> =>
  useSuspenseQuery(setUpAppsQueryOptions(useRunAuthed()))

export { SET_UP_APPS_QUERY_KEY, setUpAppsQueryOptions, useSetUpApps }
