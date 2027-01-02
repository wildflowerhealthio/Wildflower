import { HttpApiError, HttpClientError } from '@effect/platform'
import {
  type QueryClient,
  type QueryKey,
  queryOptions,
  useQuery,
  type UseQueryOptions,
} from '@tanstack/react-query'
import { readSetUpApps, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Data, Duration, Effect, Option } from 'effect'
import { useState } from 'react'

import { type RunAuthed, useRunAuthed } from '../router-context.ts'
import {
  serverSupportQueryOptions,
  useServerHasWhatTheLauncherNeeds,
} from '../server-support-query.ts'

/** The query key of the apps set up on the signed-in server: every page that shows apps reads one cache entry. */
const SET_UP_APPS_QUERY_KEY = ['set-up-apps'] as const

/**
 * How long after a read of the apps set up, answered or failed, a page
 * mounting counts as the same navigation, whose loader started that read: it
 * shows what that read gave rather than reading again.
 */
const ONE_NAVIGATION_MS = 1000

/** Whether `failure` is the server's 401: the sign-in is over, and asking again can't change that. */
const isSignInOver = (failure: unknown): boolean =>
  failure instanceof HttpApiError.Unauthorized ||
  (failure instanceof HttpClientError.ResponseError && failure.response.status === 401)

/**
 * The apps set up on the signed-in server (`readSetUpApps`), shared by the
 * loaders that start reading them and the pages that show them. Stale as
 * soon as read, so a page reads them again whenever the window regains
 * focus, and on a later mount than its own navigation's: apps are added and
 * removed in the App Catalog, in another tab. A failed read is tried once
 * more, not three times, since a page people open to launch something says
 * what it can't read rather than wait; a sign-in that is over, or without
 * the scope, isn't tried again at all. A page mounting on a failed read
 * doesn't send it again either: its navigation's loader just did.
 */
const setUpAppsQueryOptions = (
  runAuthed: RunAuthed
): UseQueryOptions<readonly SetUpApp[], Error, readonly SetUpApp[], typeof SET_UP_APPS_QUERY_KEY> =>
  queryOptions({
    queryKey: SET_UP_APPS_QUERY_KEY,
    queryFn: () => runAuthed(readSetUpApps),
    staleTime: 0,
    refetchOnMount: ({ state }) =>
      Date.now() - Math.max(state.dataUpdatedAt, state.errorUpdatedAt) > ONE_NAVIGATION_MS,
    retryOnMount: false,
    retry: (failureCount, fiberFailure) => {
      const failure = unwrapFiberFailure(fiberFailure)
      return failureCount < 1 && !isSignInOver(failure) && !isInsufficientScopeBody(failure)
    },
  })

/**
 * The apps set up on the signed-in server as the page has read them, the
 * ones every part of it shows, or read now when it hasn't yet: for a write
 * that needs them, which a failed read stops.
 */
const readSetUpAppsOnPage = (
  queryClient: QueryClient,
  runAuthed: RunAuthed
): Promise<readonly SetUpApp[]> =>
  queryClient.query({ ...setUpAppsQueryOptions(runAuthed), staleTime: 'static' })

/**
 * For a route's loader: whether the signed-in server has what the launcher
 * needs and, alongside, the apps set up on it. A server known to need an
 * update is read nothing of its apps, and one found to need it stops their
 * read, retry and all: its page shows only that it needs one
 * ({@link useSetUpAppsReading}). Resolves once the apps are read, or their
 * read has failed or stopped, and never rejects: the page's own queries hold
 * each failure. A loader starts this without waiting on it, so its page shows
 * the home screen at once and the apps once read; only Home's waits, a
 * moment, the first time ({@link readSetUpAppsWaitingTheFirstTime}).
 */
const readSetUpAppsUnlessServerNeedsUpdate = async (
  queryClient: QueryClient,
  runAuthed: RunAuthed
): Promise<void> => {
  const serverSupport = serverSupportQueryOptions(runAuthed)
  if (queryClient.getQueryData(serverSupport.queryKey) === false) return
  const setUpAppsRead = queryClient.query(setUpAppsQueryOptions(runAuthed)).catch(() => undefined)
  const serverHasWhatTheLauncherNeeds = await queryClient.query(serverSupport).then(
    (hasIt): boolean | undefined => hasIt,
    () => undefined
  )
  if (serverHasWhatTheLauncherNeeds === false) {
    await queryClient.cancelQueries({ queryKey: SET_UP_APPS_QUERY_KEY })
  }
  await setUpAppsRead
}

/**
 * How long Home's loader waits on the first read of the apps set up. Its
 * tiles need that read, so a Home drawn before it is a header over "Reading
 * the apps set up on your server…" that the tiles replace a moment later;
 * waiting this long keeps the loading screen up until the tiles can be drawn.
 * Going to Home first from Settings holds Settings up for that second instead.
 * A read slower than this gets that line after all, with Settings in reach.
 */
const FIRST_READ_WAIT = Duration.seconds(1)

/** Whether a read of the query `queryKey` has answered or failed, on this page load. */
const hasAnsweredOrFailed = (queryClient: QueryClient, queryKey: QueryKey): boolean =>
  Option.exists(
    Option.fromNullable(queryClient.getQueryState(queryKey)),
    ({ dataUpdatedAt, errorUpdatedAt }) => dataUpdatedAt > 0 || errorUpdatedAt > 0
  )

/**
 * For Home's loader: {@link readSetUpAppsUnlessServerNeedsUpdate}, waited on
 * for at most {@link FIRST_READ_WAIT} the first time: until both the apps and
 * what the server advertises have answered or failed once, since no page shows
 * the apps before then ({@link useSetUpAppsReading}), even when another page's
 * loader has read them. After that it isn't waited on at all: a later visit
 * shows the apps already read while it reads them again, and after a failure
 * says it is reading them.
 */
const readSetUpAppsWaitingTheFirstTime = async (
  queryClient: QueryClient,
  runAuthed: RunAuthed
): Promise<void> => {
  const isFirstRead =
    !hasAnsweredOrFailed(queryClient, SET_UP_APPS_QUERY_KEY) ||
    !hasAnsweredOrFailed(queryClient, serverSupportQueryOptions(runAuthed).queryKey)
  const read = readSetUpAppsUnlessServerNeedsUpdate(queryClient, runAuthed)
  if (!isFirstRead) return
  await Effect.promise(() => read).pipe(Effect.timeoutOption(FIRST_READ_WAIT), Effect.runPromise)
}

/** What a page has read of the apps set up on the server. */
type SetUpAppsReading = Data.TaggedEnum<{
  /** The apps, as the list of clients last answered; none on a server that needs an update. */
  Read: { readonly setUpApps: readonly SetUpApp[] }
  /** Not read: still being read (`None`), or the read failed, and why. */
  Unread: { readonly failure: Option.Option<unknown> }
}>
const SetUpAppsReading = Data.taggedEnum<SetUpAppsReading>()

/** The apps, still being read. */
const STILL_UNREAD = SetUpAppsReading.Unread({ failure: Option.none() })

/** The apps set up, when they have been read. */
const setUpAppsOf: (reading: SetUpAppsReading) => Option.Option<readonly SetUpApp[]> =
  SetUpAppsReading.$match({
    Read: ({ setUpApps }) => Option.some(setUpApps),
    Unread: () => Option.none(),
  })

/**
 * What a page has read of the apps set up: none, read nothing, on a server
 * that `needsUpdate`; else the apps once read, or why they aren't.
 */
const setUpAppsReadingOf = ({
  needsUpdate,
  setUpApps,
  failure,
}: {
  readonly needsUpdate: boolean
  readonly setUpApps: Option.Option<readonly SetUpApp[]>
  readonly failure: Option.Option<unknown>
}): SetUpAppsReading =>
  needsUpdate
    ? SetUpAppsReading.Read({ setUpApps: [] })
    : setUpApps.pipe(
        Option.map((read) => SetUpAppsReading.Read({ setUpApps: read })),
        Option.getOrElse(() => SetUpAppsReading.Unread({ failure }))
      )

/** What {@link useSetUpAppsReading} gives a page. */
interface SetUpAppsOnPage {
  readonly reading: SetUpAppsReading
  /** Whether the apps are being read, again or for the first time. */
  readonly isReading: boolean
  /** Reads the apps set up again, as Try again does. */
  readonly readAgain: () => void
}

/**
 * The apps set up on the signed-in server, as far as they are read: none,
 * read nothing, on a server known to need an update. Until whether it does
 * is first read, they are unread, whatever their own read has answered: a
 * server that turns out to need an update must not be said to have failed,
 * nor have apps its list doesn't name taken off its home screen. A read that
 * fails after one succeeded keeps what that one read.
 */
const useSetUpAppsReading = (): SetUpAppsOnPage => {
  const serverSupport = useServerHasWhatTheLauncherNeeds()
  const needsUpdate = serverSupport.data === false
  const query = useQuery({
    ...setUpAppsQueryOptions(useRunAuthed()),
    enabled: !needsUpdate,
  })
  // A read again after a failure clears the failure while it reads: the
  // last one stays on the page until a read answers. Once one has, a later
  // failure comes with the data already read, and isn't kept.
  const [lastFailure, setLastFailure] = useState<unknown>(null)
  const failureToKeep = query.data === undefined ? (query.error ?? lastFailure) : null
  if (failureToKeep !== lastFailure) setLastFailure(failureToKeep)
  const reading = serverSupport.isFetched
    ? setUpAppsReadingOf({
        needsUpdate,
        setUpApps: Option.fromNullable(query.data),
        failure: Option.fromNullable(failureToKeep),
      })
    : STILL_UNREAD
  return {
    reading,
    isReading: query.isFetching,
    readAgain: () => {
      void query.refetch()
    },
  }
}

export {
  FIRST_READ_WAIT,
  readSetUpAppsOnPage,
  readSetUpAppsUnlessServerNeedsUpdate,
  readSetUpAppsWaitingTheFirstTime,
  SET_UP_APPS_QUERY_KEY,
  SetUpAppsReading,
  setUpAppsOf,
  setUpAppsQueryOptions,
  useSetUpAppsReading,
}
export type { SetUpAppsOnPage }
