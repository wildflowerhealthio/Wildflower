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

/**
 * The server's own catalog, not read again while the page's queries stand:
 * what it lists changes only with the server. A new sign-in, or a new token,
 * has every query read again, this one with them.
 */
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
  // The app last asked about, kept while the dialog closes, and whether it
  // is open: the dialog stays mounted, so closing it puts focus back.
  const [asked, setAsked] = useState(Option.none<RestorableApp>())
  const [confirming, setConfirming] = useState(false)
  const restore = useMutation({
    mutationFn: ({ clientMetadata }: RestorableApp) => runAuthed(addCatalogApp(clientMetadata)),
    // The list of clients is read again before the app goes on the home
    // screen, so the page names it as it lands there.
    onSuccess: async (_standing, { app }) => {
      await queryClient.invalidateQueries({ queryKey: SET_UP_APPS_QUERY_KEY })
      addToHomeScreen(app.id)
    },
    onError: () => queryClient.invalidateQueries({ queryKey: SET_UP_APPS_QUERY_KEY }),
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
            <ErrorBanner error={`${restore.variables?.app.name ?? 'Restore'}: ${message}`} />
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
              <span>Not set up on your server now.</span>
              <button
                type="button"
                className="button-3 outline"
                aria-label={`Restore ${restorable.app.name}`}
                disabled={restore.isPending}
                onClick={() => {
                  setAsked(Option.some(restorable))
                  setConfirming(true)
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
      <ConfirmDialog
        open={confirming}
        title={`Restore ${asked.pipe(
          Option.map(({ app }) => app.name),
          Option.getOrElse(() => 'this app')
        )}?`}
        confirmLabel="Restore"
        pending={false}
        onConfirm={() => {
          setConfirming(false)
          Option.map(asked, (restorable) => {
            restore.mutate(restorable)
          })
        }}
        onCancel={() => {
          setConfirming(false)
        }}
      >
        It is set up on your server again, as it came, and put on your home screen.
      </ConfirmDialog>
    </>
  )
}

export { RestorableApps }
