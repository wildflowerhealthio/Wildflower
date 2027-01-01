import {
  type QueryClient,
  queryOptions,
  useQuery,
  type UseQueryOptions,
} from '@tanstack/react-query'
import { readSetUpApps, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Data, Option } from 'effect'
import { useState } from 'react'

import { type RunAuthed, useRunAuthed } from '../router-context.ts'
import {
  serverSupportQueryOptions,
  useServerHasWhatTheLauncherNeeds,
} from '../server-support-query.ts'

/** The query key of the apps set up on the signed-in server: every page that shows apps reads one cache entry. */
const SET_UP_APPS_QUERY_KEY = ['set-up-apps'] as const

/**
 * How long after a read of the apps set up a page mounting counts as the
 * same navigation, whose loader started that read: it shows what that read
 * gave rather than reading again.
 */
const ONE_NAVIGATION_MS = 1000

/**
 * The apps set up on the signed-in server (`readSetUpApps`), shared by the
 * loaders that start reading them and the pages that show them. Stale as
 * soon as read, so a page reads them again whenever the window regains
 * focus, and on a later mount than its own navigation's: apps are added and
 * removed in the App Catalog, in another tab. A failed read is tried once
 * more, not three times, since a page people open to launch something says
 * what it can't read rather than wait; a sign-in without the scope isn't
 * tried again at all.
 */
const setUpAppsQueryOptions = (
  runAuthed: RunAuthed
): UseQueryOptions<readonly SetUpApp[], Error, readonly SetUpApp[], typeof SET_UP_APPS_QUERY_KEY> =>
  queryOptions({
    queryKey: SET_UP_APPS_QUERY_KEY,
    queryFn: () => runAuthed(readSetUpApps),
    staleTime: 0,
    refetchOnMount: ({ state }) => Date.now() - state.dataUpdatedAt > ONE_NAVIGATION_MS,
    retry: (failureCount, failure) =>
      failureCount < 1 && !isInsufficientScopeBody(unwrapFiberFailure(failure)),
  })

/**
 * For a route's loader: whether the signed-in server has what the launcher
 * needs, then, unless it is known not to, the apps set up on it. A server
 * known to need an update is read nothing of its apps, so its page shows
 * that it needs one. The apps' read is started, not waited on: the page
 * shows the home screen at once, its apps once read, or says it couldn't
 * read them.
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
  void queryClient.query(setUpAppsQueryOptions(runAuthed)).catch(() => undefined)
}

/** What a page has read of the apps set up on the server. */
type SetUpAppsReading = Data.TaggedEnum<{
  /** The apps, as the list of clients last answered; none on a server that needs an update. */
  Read: { readonly setUpApps: readonly SetUpApp[] }
  /** Not read: still being read (`None`), or the read failed, and why. */
  Unread: { readonly failure: Option.Option<unknown> }
}>
const SetUpAppsReading = Data.taggedEnum<SetUpAppsReading>()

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
 * read nothing, on a server known to need an update. A read that fails
 * after one succeeded keeps what that one read.
 */
const useSetUpAppsReading = (): SetUpAppsOnPage => {
  const serverSupport = useServerHasWhatTheLauncherNeeds()
  const needsUpdate = serverSupport.data === false
  const query = useQuery({
    ...setUpAppsQueryOptions(useRunAuthed()),
    enabled: !needsUpdate,
  })
  // A read again after a failure clears the failure while it reads: the
  // last one stays on the page until a read answers.
  const [lastFailure, setLastFailure] = useState<unknown>(null)
  if (query.error !== null && query.error !== lastFailure) setLastFailure(query.error)
  if (query.data !== undefined && lastFailure !== null) setLastFailure(null)
  const reading = setUpAppsReadingOf({
    needsUpdate,
    setUpApps: Option.fromNullable(query.data),
    failure: Option.fromNullable(query.error ?? lastFailure),
  })
  return {
    reading,
    isReading: query.isFetching,
    readAgain: () => {
      void query.refetch()
    },
  }
}

export {
  readSetUpAppsUnlessServerNeedsUpdate,
  SET_UP_APPS_QUERY_KEY,
  SetUpAppsReading,
  setUpAppsOf,
  setUpAppsQueryOptions,
  useSetUpAppsReading,
}
export type { SetUpAppsOnPage }
