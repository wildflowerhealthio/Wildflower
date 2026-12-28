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
import { Array, Data, Duration, HashMap, Option, pipe } from 'effect'
import { useState } from 'react'

import { useRunAuthed } from '../../../queries.ts'

/** The query key of where the catalog app `appId` stands with the server. */
const catalogAppStandingQueryKey = (appId: string) => ['catalog-app-standing', appId] as const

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
 * Where each of `apps` stands with the server, each read on its own, paired
 * with its app. Reading every app from one list instead is a change to this
 * hook and `readCatalogAppStanding` only.
 */
const useCatalogAppStandings = (apps: readonly AppCatalog.App[]): readonly AppWithStanding[] => {
  const runAuthed = useRunAuthed()
  return useQueries({
    queries: apps.map((app) => ({
      queryKey: catalogAppStandingQueryKey(app.id),
      queryFn: () => runAuthed(readCatalogAppStanding(app)),
      staleTime: STANDING_STALE_TIME,
      refetchOnWindowFocus: true,
    })),
    combine: (standings) => Array.zip(apps, standings),
  })
}

/** Why the last add or remove of an app failed: what `runAuthed` rejected with. */
type CatalogAppChangeFailure = Data.TaggedEnum<{
  AddFailed: { readonly failure: unknown }
  RemoveFailed: { readonly failure: unknown }
}>
const CatalogAppChangeFailure = Data.taggedEnum<CatalogAppChangeFailure>()

/** Which of an app's actions to focus once its row settles after a change. */
interface FocusRequest {
  readonly appId: string
  /** The action to focus when the row offers it; otherwise its first button, or its name's link. */
  readonly action: 'add' | 'remove'
}

/** What {@link useCatalogAppChanges} gives the page. */
interface CatalogAppChanges {
  readonly addApp: (app: AppCatalog.App) => void
  readonly removeApp: (app: AppCatalog.App) => void
  /** Whether an add or remove is in flight, which every other waits on. */
  readonly isChanging: boolean
  /** The id of the app being added, while one is. */
  readonly appIdBeingAdded: Option.Option<string>
  /** The id of the app being removed, while one is. */
  readonly appIdBeingRemoved: Option.Option<string>
  /** Why the last add or remove of the app `appId` failed, if it did. */
  readonly failureOf: (appId: string) => Option.Option<CatalogAppChangeFailure>
  /**
   * Where focus goes once a change has settled, since the button pressed
   * is gone or was disabled: after Add, Remove; after Remove, Add; after a
   * refusal, the action refused.
   */
  readonly focusRequest: Option.Option<FocusRequest>
  /** Drops {@link focusRequest} once the row has moved focus. */
  readonly forgetFocusRequest: () => void
}

/** The id of the app `mutation` is changing, while it is in flight. */
const appIdWhilePending = ({
  isPending,
  variables,
}: UseMutationResult<CatalogAppStanding, Error, AppCatalog.App>): Option.Option<string> =>
  Option.fromNullable(variables).pipe(
    Option.filter(() => isPending),
    Option.map(({ id }) => id)
  )

/**
 * Adding and removing catalog apps, one at a time. Each answers where the app
 * then stands, which replaces its read. A failure is kept for its app until
 * its next add or remove, and its standing is read again; nothing is retried.
 */
const useCatalogAppChanges = (): CatalogAppChanges => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const [failures, setFailures] = useState(HashMap.empty<string, CatalogAppChangeFailure>())
  const [focusRequest, setFocusRequest] = useState(Option.none<FocusRequest>())
  const requestFocus = (app: AppCatalog.App, action: FocusRequest['action']): void => {
    setFocusRequest(Option.some({ appId: app.id, action }))
  }

  const forgetFailureOf = (app: AppCatalog.App): void => {
    setFailures(HashMap.remove(app.id))
  }
  const keepStanding = (app: AppCatalog.App, standing: CatalogAppStanding): void => {
    queryClient.setQueryData(catalogAppStandingQueryKey(app.id), standing)
  }
  const keepFailure = (app: AppCatalog.App, failure: CatalogAppChangeFailure): void => {
    setFailures(HashMap.set(app.id, failure))
    void queryClient.invalidateQueries({ queryKey: catalogAppStandingQueryKey(app.id) })
  }

  const addMutation = useMutation({
    mutationFn: (app: AppCatalog.App) => runAuthed(addCatalogApp(app)),
    onMutate: forgetFailureOf,
    onSuccess: (standing, app) => {
      keepStanding(app, standing)
      requestFocus(app, 'remove')
    },
    onError: (failure, app) => {
      keepFailure(app, CatalogAppChangeFailure.AddFailed({ failure }))
      requestFocus(app, 'add')
    },
  })
  const removeMutation = useMutation({
    mutationFn: (app: AppCatalog.App) => runAuthed(removeCatalogApp(app)),
    onMutate: forgetFailureOf,
    onSuccess: (standing, app) => {
      keepStanding(app, standing)
      requestFocus(app, 'add')
    },
    onError: (failure, app) => {
      keepFailure(app, CatalogAppChangeFailure.RemoveFailed({ failure }))
      requestFocus(app, 'remove')
    },
  })

  return {
    addApp: (app) => {
      addMutation.mutate(app)
    },
    removeApp: (app) => {
      removeMutation.mutate(app)
    },
    isChanging: addMutation.isPending || removeMutation.isPending,
    appIdBeingAdded: appIdWhilePending(addMutation),
    appIdBeingRemoved: appIdWhilePending(removeMutation),
    failureOf: (appId) => HashMap.get(failures, appId),
    focusRequest,
    forgetFocusRequest: () => {
      setFocusRequest(Option.none())
    },
  }
}

export { CatalogAppChangeFailure, useCatalogAppChanges, useCatalogAppStandings }
export type { AppWithStanding, CatalogAppChanges, FocusRequest }
