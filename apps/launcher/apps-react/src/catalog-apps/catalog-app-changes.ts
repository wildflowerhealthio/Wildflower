import {
  useMutation,
  useQueries,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  addCatalogApp,
  type CatalogAppStanding,
  HomeScreen,
  readCatalogAppStanding,
  removeCatalogApp,
} from '@wildflowerhealthio/apps-core-js'
import type { ClientRegistration } from '@wildflowerhealthio/apps-core-js/http-api-definition'
import { Array, Data, Duration, HashMap, Option, pipe } from 'effect'
import { useCallback, useState } from 'react'

import {
  HomeScreenSaveFailure,
  saveFailureOf,
  useHomeScreenChanges,
} from '../home-screen/home-screen-changes.ts'
import { useRunAuthed } from '../router-context.ts'

/**
 * One catalog's entry for one app: what a standing is a fact about, since
 * the standing compares the server's client with the entry's id, and two
 * catalogs may each list an entry with the same id.
 */
interface CatalogEntry {
  readonly catalogBaseUrl: URL
  readonly app: AppCatalog.App
}

/** The home screen's entry for the app of `entry`, named as its catalog lists it. */
const homeScreenEntryOf = ({ catalogBaseUrl, app }: CatalogEntry): HomeScreen.CatalogApp =>
  HomeScreen.makeCatalogApp({ catalog: catalogBaseUrl.href, id: app.id }, Option.some(app.name))

/** A string naming `entry`, unique across the page's catalogs: its catalog's base URL and its id. */
const entryKeyOf = ({ catalogBaseUrl, app }: CatalogEntry): string =>
  `${catalogBaseUrl.href} ${app.id}`

/** The query key of where `entry` stands with the server. */
const catalogAppStandingQueryKey = ({ catalogBaseUrl, app }: CatalogEntry) =>
  ['catalog-app-standing', catalogBaseUrl.href, app.id] as const

/** One catalog entry, and where its app stands with the server as read so far. */
type EntryWithStanding = readonly [CatalogEntry, UseQueryResult<CatalogAppStanding>]

/**
 * How long a standing read counts as current. Apps are added and removed
 * outside this page too (another browser, Wildflower Authorization), so a
 * read is redone after seconds, not the launcher's usual five minutes, and
 * again whenever the window regains focus.
 */
const STANDING_STALE_TIME = pipe(10, Duration.seconds, Duration.toMillis)

/**
 * Where the app of each of `catalogEntries` stands with the server, each
 * read on its own, paired with its entry. Browse apps and the home screen
 * read one cache, so a change on one page shows on the other.
 */
const useCatalogAppStandings = (
  catalogEntries: readonly CatalogEntry[]
): readonly EntryWithStanding[] => {
  const runAuthed = useRunAuthed()
  return useQueries({
    queries: catalogEntries.map((entry) => ({
      queryKey: catalogAppStandingQueryKey(entry),
      queryFn: () => runAuthed(readCatalogAppStanding(entry.app)),
      staleTime: STANDING_STALE_TIME,
      refetchOnWindowFocus: true,
    })),
    combine: (standings) => Array.zip(catalogEntries, standings),
  })
}

/** An add or remove of one entry's client, registered with `clientMetadata`. */
interface CatalogAppChange extends CatalogEntry {
  readonly clientMetadata: ClientRegistration.ClientMetadata
}

/** Why the last add or remove of an entry failed: what `runAuthed` rejected with. */
type CatalogAppChangeFailure = Data.TaggedEnum<{
  AddFailed: { readonly failure: unknown }
  RemoveFailed: { readonly failure: unknown }
}>
const CatalogAppChangeFailure = Data.taggedEnum<CatalogAppChangeFailure>()

/** Which of an entry's actions to focus once its row settles after a change. */
interface FocusRequest {
  readonly entryKey: string
  /** The action to focus when the row offers it; otherwise its first button, or its name's link. */
  readonly action: 'add' | 'remove'
}

/** What {@link useCatalogAppChanges} gives the page. */
interface CatalogAppChanges {
  /** Registers the app, then puts it at the end of the home screen. */
  readonly addApp: (change: CatalogAppChange) => void
  /** Takes the app off the home screen, then deletes its client. */
  readonly removeApp: (change: CatalogAppChange) => void
  /**
   * What the last add or remove did that the Owner should know, when its
   * app was added or removed but the home screen wasn't changed to match.
   */
  readonly homeScreenFollowUp: Option.Option<string>
  /** Puts an added app that isn't on the home screen at its end. */
  readonly putOnHomeScreen: (entry: CatalogEntry) => void
  /** Whether an add, a remove or a home-screen change is in flight, which every other waits on. */
  readonly isChanging: boolean
  /** Why the last change to the home screen was not saved, if it wasn't. */
  readonly homeScreenSaveFailure: Option.Option<HomeScreenSaveFailure>
  /** The key of the entry being added, while one is. */
  readonly entryKeyBeingAdded: Option.Option<string>
  /** The key of the entry being removed, while one is. */
  readonly entryKeyBeingRemoved: Option.Option<string>
  /** Why the last add or remove of the entry `entryKey` failed, if it did. */
  readonly failureOf: (entryKey: string) => Option.Option<CatalogAppChangeFailure>
  /**
   * Where focus goes once a change has settled, since the button pressed
   * is gone or was disabled: after Add, Remove; after Remove, Add; after a
   * refusal, the action refused.
   */
  readonly focusRequest: Option.Option<FocusRequest>
  /** Drops {@link focusRequest}: it has been carried out, or the search changed. */
  readonly forgetFocusRequest: () => void
  /** Drops {@link focusRequest} if it is for `entryKey`, whose row has gone. */
  readonly forgetFocusRequestFor: (entryKey: string) => void
}

/** The key of the entry `mutation` is changing, while it is in flight. */
const entryKeyWhilePending = ({
  isPending,
  variables,
}: Pick<
  UseMutationResult<unknown, Error, CatalogAppChange>,
  'isPending' | 'variables'
>): Option.Option<string> =>
  Option.fromNullable(variables).pipe(
    Option.filter(() => isPending),
    Option.map(entryKeyOf)
  )

/** Why the home screen wasn't changed to match an app added or removed, in words. */
const homeScreenNotChangedBecause: (failure: HomeScreenSaveFailure) => string =
  HomeScreenSaveFailure.$match({
    ChangedElsewhere: () =>
      'Your home screen wasn’t changed because it was changed in another tab or on another device.',
    FromNewerLauncher: () => 'Your home screen wasn’t changed because it can’t be read right now.',
    Damaged: () => 'Your home screen wasn’t changed because it can’t be read right now.',
    Failed: () => 'Your home screen wasn’t changed. Try again in a moment.',
  })

/**
 * Adding and removing catalog apps, one at a time. Each answers where the app
 * then stands, which replaces its read; a read in flight is cancelled first,
 * so it can't overwrite the answer. A failure is kept for its entry until its
 * next add or remove, and its standing is read again; nothing is retried.
 *
 * Each is two writes, ordered so a failure halfway leaves the less
 * surprising state: an add registers the app, then puts it on the home
 * screen; a remove takes it off the home screen, then deletes its client,
 * so a tile is never left for an app that is gone. When the home screen
 * can't be changed (saved by a newer launcher, damaged, changed elsewhere),
 * an add still adds the app, and a remove still removes it when the home
 * screen can't be read, and {@link CatalogAppChanges.homeScreenFollowUp}
 * says so; a remove whose home-screen write fails otherwise removes nothing.
 */
const useCatalogAppChanges = (): CatalogAppChanges => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  // Two parts on the one queue: what follows an add or a remove reports
  // through `homeScreenFollowUp`, Add to home screen through its own failure.
  const followUpChanges = useHomeScreenChanges()
  const { changeHomeScreen, isSaving, saveFailure: putOnHomeScreenFailure } = useHomeScreenChanges()
  const [homeScreenFollowUp, setHomeScreenFollowUp] = useState(Option.none<string>())
  const [failures, setFailures] = useState(HashMap.empty<string, CatalogAppChangeFailure>())
  const [focusRequest, setFocusRequest] = useState(Option.none<FocusRequest>())
  // Stable, so a row's effects that call them run only when what they watch changes.
  const forgetFocusRequest = useCallback((): void => {
    setFocusRequest(Option.none())
  }, [])
  const forgetFocusRequestFor = useCallback((entryKey: string): void => {
    setFocusRequest(Option.filter((request) => request.entryKey !== entryKey))
  }, [])

  // The request is made as the change starts, so a row that goes meanwhile
  // (a search hiding it) drops it, and settling can't bring it back.
  const startChange = async (change: CatalogAppChange): Promise<void> => {
    setFailures(HashMap.remove(entryKeyOf(change)))
    setFocusRequest(Option.some({ entryKey: entryKeyOf(change), action: 'add' }))
    await queryClient.cancelQueries({ queryKey: catalogAppStandingQueryKey(change) })
  }
  const keepStanding = (change: CatalogAppChange, standing: CatalogAppStanding): void => {
    queryClient.setQueryData(catalogAppStandingQueryKey(change), standing)
  }
  const keepFailure = (change: CatalogAppChange, failure: CatalogAppChangeFailure): void => {
    setFailures(HashMap.set(entryKeyOf(change), failure))
    void queryClient.invalidateQueries({ queryKey: catalogAppStandingQueryKey(change) })
  }
  const focusOnSettling = (change: CatalogAppChange, action: FocusRequest['action']): void => {
    setFocusRequest(
      Option.map((request) =>
        request.entryKey === entryKeyOf(change) ? { ...request, action } : request
      )
    )
  }

  const addMutation = useMutation({
    mutationFn: ({ clientMetadata }: CatalogAppChange) => runAuthed(addCatalogApp(clientMetadata)),
    onMutate: async (change) => {
      setHomeScreenFollowUp(Option.none())
      await startChange(change)
    },
    onSuccess: async (standing, change) => {
      keepStanding(change, standing)
      focusOnSettling(change, 'remove')
      await followUpChanges
        .changeHomeScreenAsync((homeScreen) =>
          HomeScreen.withCatalogApp(homeScreen, homeScreenEntryOf(change))
        )
        .catch((failure: unknown) => {
          setHomeScreenFollowUp(
            Option.some(
              `${change.app.name} was added to your server. ${homeScreenNotChangedBecause(saveFailureOf(failure))}`
            )
          )
        })
    },
    onError: (failure, change) => {
      keepFailure(change, CatalogAppChangeFailure.AddFailed({ failure }))
      focusOnSettling(change, 'add')
    },
  })
  const removeMutation = useMutation({
    mutationFn: async (change: CatalogAppChange) => {
      const homeScreenUnchanged = await followUpChanges
        .changeHomeScreenAsync((homeScreen) =>
          HomeScreen.withoutCatalogApp(homeScreen, homeScreenEntryOf(change))
        )
        .then(
          () => Option.none<HomeScreenSaveFailure>(),
          (failure: unknown) => {
            const saveFailure = saveFailureOf(failure)
            // Only a home screen that can't be read lets the app go regardless.
            if (
              HomeScreenSaveFailure.$is('FromNewerLauncher')(saveFailure) ||
              HomeScreenSaveFailure.$is('Damaged')(saveFailure)
            ) {
              return Option.some(saveFailure)
            }
            throw failure
          }
        )
      const standing = await runAuthed(removeCatalogApp(change.clientMetadata))
      return { standing, homeScreenUnchanged }
    },
    onMutate: async (change) => {
      setHomeScreenFollowUp(Option.none())
      await startChange(change)
    },
    onSuccess: ({ standing, homeScreenUnchanged }, change) => {
      keepStanding(change, standing)
      focusOnSettling(change, 'add')
      setHomeScreenFollowUp(
        Option.map(
          homeScreenUnchanged,
          (saveFailure) =>
            `${change.app.name} was removed from your server. ${homeScreenNotChangedBecause(saveFailure)}`
        )
      )
    },
    onError: (failure, change) => {
      keepFailure(change, CatalogAppChangeFailure.RemoveFailed({ failure }))
      focusOnSettling(change, 'remove')
    },
  })

  return {
    addApp: (change) => {
      addMutation.mutate(change)
    },
    removeApp: (change) => {
      removeMutation.mutate(change)
    },
    putOnHomeScreen: (entry) => {
      setFocusRequest(Option.some({ entryKey: entryKeyOf(entry), action: 'remove' }))
      changeHomeScreen((homeScreen) =>
        HomeScreen.withCatalogApp(homeScreen, homeScreenEntryOf(entry))
      )
    },
    isChanging: addMutation.isPending || removeMutation.isPending || isSaving,
    homeScreenSaveFailure: putOnHomeScreenFailure,
    homeScreenFollowUp,
    entryKeyBeingAdded: entryKeyWhilePending(addMutation),
    entryKeyBeingRemoved: entryKeyWhilePending(removeMutation),
    failureOf: (entryKey) => HashMap.get(failures, entryKey),
    focusRequest,
    forgetFocusRequest,
    forgetFocusRequestFor,
  }
}

export {
  CatalogAppChangeFailure,
  catalogAppStandingQueryKey,
  entryKeyOf,
  homeScreenEntryOf,
  useCatalogAppChanges,
  useCatalogAppStandings,
}
export type { CatalogAppChange, CatalogAppChanges, CatalogEntry, EntryWithStanding, FocusRequest }
