import {
  queryOptions,
  useSuspenseQuery,
  type UseSuspenseQueryOptions,
  type UseSuspenseQueryResult,
} from '@tanstack/react-query'
import {
  HomeScreenText,
  readHomeScreen,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'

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
 * Whether this launcher may change the home screen `storedHomeScreen`: one
 * it can read, or none yet (the first run writes it). One a newer launcher
 * saved, or a damaged one, is offered no control that changes it, anywhere.
 */
const homeScreenCanBeChanged = (storedHomeScreen: Option.Option<StoredHomeScreen>): boolean =>
  Option.match(storedHomeScreen, {
    onNone: () => true,
    onSome: ({ text }) => HomeScreenText.$is('Readable')(text),
  })

export {
  HOME_SCREEN_QUERY_KEY,
  homeScreenQueryOptions,
  homeScreenCanBeChanged,
  useStoredHomeScreen,
}
