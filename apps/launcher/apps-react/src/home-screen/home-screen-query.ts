import {
  queryOptions,
  useSuspenseQuery,
  type UseSuspenseQueryOptions,
  type UseSuspenseQueryResult,
} from '@tanstack/react-query'
import {
  readHomeScreen,
  readServerSupport,
  type ServerSupport,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import type { Option } from 'effect'

import { type RunAuthed, useRunAuthed } from '../router-context.ts'

/** The home screen's query key: every page that shows or changes it reads one cache entry. */
const HOME_SCREEN_QUERY_KEY = ['home-screen'] as const

/**
 * The home screen the signed-in server keeps (`readHomeScreen`), or none
 * before the first write. Shared by the loaders that read it ahead and the
 * pages that show it.
 */
const homeScreenQueryOptions = (
  runAuthed: RunAuthed
): UseSuspenseQueryOptions<
  Option.Option<StoredHomeScreen>,
  Error,
  Option.Option<StoredHomeScreen>,
  typeof HOME_SCREEN_QUERY_KEY
> =>
  queryOptions({
    queryKey: HOME_SCREEN_QUERY_KEY,
    queryFn: () => runAuthed(readHomeScreen),
  })

/** The home screen, from the cache a loader has filled. */
const useStoredHomeScreen = (): UseSuspenseQueryResult<Option.Option<StoredHomeScreen>> =>
  useSuspenseQuery(homeScreenQueryOptions(useRunAuthed()))

/**
 * What the signed-in server advertises of what the launcher needs, read
 * once a page: a server doesn't change what it serves under a session.
 */
const serverSupportQueryOptions = (
  runAuthed: RunAuthed
): UseSuspenseQueryOptions<ServerSupport, Error, ServerSupport, readonly ['server-support']> =>
  queryOptions({
    queryKey: ['server-support'] as const,
    queryFn: () => runAuthed(readServerSupport),
    staleTime: Infinity,
  })

export {
  HOME_SCREEN_QUERY_KEY,
  homeScreenQueryOptions,
  serverSupportQueryOptions,
  useStoredHomeScreen,
}
