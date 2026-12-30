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
  readCatalogAppStanding,
  removeCatalogApp,
} from '@wildflowerhealthio/apps-core-js'
import type { ClientRegistration } from '@wildflowerhealthio/apps-core-js/http-api-definition'
import { Array, Data, Duration, HashMap, Option, pipe } from 'effect'
import { useCallback, useState } from 'react'

import { useRunAuthed } from '../../../queries.ts'

/**
 * One catalog's entry for one app: what a standing is a fact about, since
 * the standing compares the server's client with the entry's id, and two
 * catalogs may each list an entry with the same id.
 */
interface CatalogEntry {
  readonly catalogBaseUrl: URL
  readonly app: AppCatalog.App
}

/** A string naming `entry`, unique across the page's catalogs: its catalog's base URL and its id. */
const entryKeyOf = ({ catalogBaseUrl, app }: CatalogEntry): string =>
  `${catalogBaseUrl.href} ${app.id}`

/**
 * The query key of where `entry` stands with the server. It holds the whole
 * app, not its id alone: a standing carries the metadata Add sends, so an
 * entry the catalog has since changed is another read.
 */
const catalogAppStandingQueryKey = ({ catalogBaseUrl, app }: CatalogEntry) =>
  ['catalog-app-standing', catalogBaseUrl.href, app] as const

/** One app, and where it stands with the server as read so far. */
type AppWithStanding = readonly [AppCatalog.App, UseQueryResult<CatalogAppStanding>]

/**
 * How long a standing read counts as current. Apps are added and removed
 * outside this page too (another browser, Wildflower Authorization), so a
 * read is redone after seconds, not the launcher's usual five minutes, and
 * again whenever the window regains focus.
 */
const STANDING_STALE_TIME = pipe(10, Duration.seconds, Duration.toMillis)

/**
 * Where each of `apps`, the entries of the catalog at `catalogBaseUrl`,
 * stands with the server, each read on its own, paired with its app.
 */
const useCatalogAppStandings = (
  catalogBaseUrl: URL,
  apps: readonly AppCatalog.App[]
): readonly AppWithStanding[] => {
  const runAuthed = useRunAuthed()
  return useQueries({
    queries: apps.map((app) => ({
      queryKey: catalogAppStandingQueryKey({ catalogBaseUrl, app }),
      queryFn: () => runAuthed(readCatalogAppStanding(app)),
      staleTime: STANDING_STALE_TIME,
      refetchOnWindowFocus: true,
    })),
    combine: (standings) => Array.zip(apps, standings),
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
  readonly addApp: (change: CatalogAppChange) => void
  readonly removeApp: (change: CatalogAppChange) => void
  /** Whether an add or remove is in flight, which every other waits on. */
  readonly isChanging: boolean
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
}: UseMutationResult<CatalogAppStanding, Error, CatalogAppChange>): Option.Option<string> =>
  Option.fromNullable(variables).pipe(
    Option.filter(() => isPending),
    Option.map(entryKeyOf)
  )

/**
 * Adding and removing catalog apps, one at a time. Each answers where the app
 * then stands, which replaces its read; a read in flight is cancelled as the
 * change starts and again before its answer is kept, so it can't overwrite
 * the answer. A failure is kept for its entry until its next add or remove,
 * and its standing is read again; nothing is retried.
 */
const useCatalogAppChanges = (): CatalogAppChanges => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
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
  const keepStanding = async (
    change: CatalogAppChange,
    standing: CatalogAppStanding
  ): Promise<void> => {
    const queryKey = catalogAppStandingQueryKey(change)
    // The window regaining focus starts reads during the change too.
    await queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(queryKey, standing)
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
    onMutate: startChange,
    onSuccess: async (standing, change) => {
      await keepStanding(change, standing)
      focusOnSettling(change, 'remove')
    },
    onError: (failure, change) => {
      keepFailure(change, CatalogAppChangeFailure.AddFailed({ failure }))
      focusOnSettling(change, 'add')
    },
  })
  const removeMutation = useMutation({
    mutationFn: ({ clientMetadata }: CatalogAppChange) =>
      runAuthed(removeCatalogApp(clientMetadata)),
    onMutate: startChange,
    onSuccess: async (standing, change) => {
      await keepStanding(change, standing)
      focusOnSettling(change, 'add')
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
    isChanging: addMutation.isPending || removeMutation.isPending,
    entryKeyBeingAdded: entryKeyWhilePending(addMutation),
    entryKeyBeingRemoved: entryKeyWhilePending(removeMutation),
    failureOf: (entryKey) => HashMap.get(failures, entryKey),
    focusRequest,
    forgetFocusRequest,
    forgetFocusRequestFor,
  }
}

export { CatalogAppChangeFailure, entryKeyOf, useCatalogAppChanges, useCatalogAppStandings }
export type { AppWithStanding, CatalogAppChange, CatalogAppChanges, CatalogEntry, FocusRequest }
