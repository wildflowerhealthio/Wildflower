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
import { Array, Data, HashMap, Option } from 'effect'
import { useState } from 'react'

import { useRunAuthed } from '../../../queries.ts'

/** The query key of where the catalog app `appId` stands with the server. */
const catalogAppStandingQueryKey = (appId: string) => ['catalog-app-standing', appId] as const

/** One app, and where it stands with the server as read so far. */
type AppWithStanding = readonly [AppCatalog.App, UseQueryResult<CatalogAppStanding>]

/** Where each of `apps` stands with the server, each read on its own, paired with its app. */
const useCatalogAppStandings = (apps: readonly AppCatalog.App[]): readonly AppWithStanding[] => {
  const runAuthed = useRunAuthed()
  return useQueries({
    queries: apps.map((app) => ({
      queryKey: catalogAppStandingQueryKey(app.id),
      queryFn: () => runAuthed(readCatalogAppStanding(app)),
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
    },
    onError: (failure, app) => {
      keepFailure(app, CatalogAppChangeFailure.AddFailed({ failure }))
    },
  })
  const removeMutation = useMutation({
    mutationFn: (app: AppCatalog.App) => runAuthed(removeCatalogApp(app)),
    onMutate: forgetFailureOf,
    onSuccess: (standing, app) => {
      keepStanding(app, standing)
    },
    onError: (failure, app) => {
      keepFailure(app, CatalogAppChangeFailure.RemoveFailed({ failure }))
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
  }
}

export { CatalogAppChangeFailure, useCatalogAppChanges, useCatalogAppStandings }
export type { AppWithStanding, CatalogAppChanges }
