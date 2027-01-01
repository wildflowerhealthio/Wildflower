import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addCatalogApp,
  addFailureReasonOf,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import {
  makeRestorableApps,
  readServerCatalog,
  type RestorableApp,
  type SetUpApp,
} from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import {
  ConfirmDialog,
  ErrorBanner,
  ItemList,
  type ItemListItem,
} from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import { type JSX, useState } from 'react'

import { useRunAuthed } from '../../../router-context.ts'
import { AppIcon } from '../../../set-up-apps/app-icon.tsx'
import { SET_UP_APPS_QUERY_KEY } from '../../../set-up-apps/set-up-apps-query.ts'
import styles from './-restorable-apps.module.css'

/** The server's own catalog, read once a page: what it lists changes only with the server. */
const SERVER_CATALOG_QUERY_KEY = ['server-catalog'] as const

/**
 * Under "Came with your server", the apps the server's own catalog lists
 * that aren't set up on it now, each with its logo, name and Restore;
 * nothing when there are none, or while the catalog can't be read. Restore
 * asks once, then sets the app up on the server again, from its entry
 * there, and puts it on the home screen.
 */
function RestorableApps({
  setUpApps,
  addToHomeScreen,
}: {
  readonly setUpApps: readonly SetUpApp[]
  /** Puts the app registered for `softwareId` on the home screen, once it is set up again. */
  readonly addToHomeScreen: (softwareId: string) => void
}): JSX.Element | null {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const serverCatalog = useQuery({
    queryKey: SERVER_CATALOG_QUERY_KEY,
    queryFn: () => runAuthed(readServerCatalog),
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  })
  const [confirming, setConfirming] = useState(Option.none<RestorableApp>())
  const restore = useMutation({
    mutationFn: ({ clientMetadata }: RestorableApp) => runAuthed(addCatalogApp(clientMetadata)),
    onSuccess: (_standing, { app }) => {
      addToHomeScreen(app.id)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: SET_UP_APPS_QUERY_KEY }),
  })
  const restorableApps = makeRestorableApps(serverCatalog.data ?? [], setUpApps)
  if (!Array.isNonEmptyReadonlyArray(restorableApps)) return null
  const failure = restore.isError
    ? Option.some(addFailureReasonOf(unwrapFiberFailure(restore.error)))
    : Option.none()
  return (
    <>
      {failure.pipe(
        Option.map(({ message, serverSaid }) => (
          <div key="failure" className={styles['restorable-apps__failure']}>
            <ErrorBanner error={`Couldn’t restore it. ${message}`} />
            {serverSaid.pipe(
              Option.map((words) => (
                <p key="server-said" className={styles['restorable-apps__server-said']}>
                  Your server said: {words}
                </p>
              )),
              Option.getOrNull
            )}
          </div>
        )),
        Option.getOrNull
      )}
      <ItemList
        title="Came with your server"
        maxLines={null}
        items={Array.map(restorableApps, (restorable): ItemListItem => ({
          id: restorable.app.id,
          leading: (
            <AppIcon logo={Option.some(restorable.app.iconUrl)} name={restorable.app.name} />
          ),
          title: restorable.app.name,
          subtitle: (
            <span className={styles['restorable-apps__text']}>
              <span>Removed from your server.</span>
              <button
                type="button"
                className="button-3 outline"
                aria-label={`Restore ${restorable.app.name}`}
                disabled={restore.isPending}
                onClick={() => {
                  setConfirming(Option.some(restorable))
                }}
              >
                {restore.isPending && restore.variables?.app.id === restorable.app.id
                  ? 'Restoring…'
                  : 'Restore'}
              </button>
            </span>
          ),
        }))}
      />
      {confirming.pipe(
        Option.map((restorable) => (
          <ConfirmDialog
            key="confirm"
            open
            title={`Restore ${restorable.app.name}?`}
            confirmLabel="Restore"
            pending={false}
            onConfirm={() => {
              setConfirming(Option.none())
              restore.mutate(restorable)
            }}
            onCancel={() => {
              setConfirming(Option.none())
            }}
          >
            <p className="text-body-2">
              It is set up on your server again, as it came, and put on your home screen.
            </p>
          </ConfirmDialog>
        )),
        Option.getOrNull
      )}
    </>
  )
}

export { RestorableApps }
