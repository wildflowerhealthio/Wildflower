import { useMutation, useQueryClient } from '@tanstack/react-query'
import { startNewHomeScreen, type StoredHomeScreen } from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ConfirmDialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useState } from 'react'

import { HOME_SCREEN_CHANGES, saveFailureOf } from '../../../home-screen/home-screen-changes.ts'
import { HOME_SCREEN_QUERY_KEY } from '../../../home-screen/home-screen-query.ts'
import { HomeScreenSaveNotice } from '../../../home-screen/home-screen-save-notice.tsx'
import { useRunAuthed } from '../../../router-context.ts'
import { setUpAppsQueryOptions } from '../../../set-up-apps/set-up-apps-query.ts'
import styles from './-reset-home-screen.module.css'

/**
 * Reset home screen: after a confirmation, replaces `storedHomeScreen` with
 * the one a first run writes (`startNewHomeScreen`, keeping no bookmark), so
 * Home offers every other set-up app again. It queues with the page's other
 * changes to the home screen, and, as they do, writes over the version read
 * and reads the home screen again when the write fails, saying why above
 * its button.
 */
function ResetHomeScreen({
  storedHomeScreen,
  isSaving,
  onReset,
}: {
  readonly storedHomeScreen: StoredHomeScreen
  /** Whether any change to the home screen is being saved on this page. */
  readonly isSaving: boolean
  /** Runs once the reset home screen is stored, before the page shows it. */
  readonly onReset: () => void
}): JSX.Element {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const reset = useMutation({
    mutationKey: [HOME_SCREEN_CHANGES],
    scope: { id: HOME_SCREEN_CHANGES },
    // The apps the page has read as set up, read now if they aren't yet: a
    // read that fails resets nothing.
    mutationFn: async () => {
      const setUpApps = await queryClient.query({
        ...setUpAppsQueryOptions(runAuthed),
        staleTime: 'static',
      })
      return runAuthed(startNewHomeScreen(storedHomeScreen, setUpApps, []))
    },
    onSuccess: (resetHomeScreen) => {
      onReset()
      queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, Option.some(resetHomeScreen))
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: HOME_SCREEN_QUERY_KEY })
    },
  })
  return (
    <div className={styles['reset-home-screen']}>
      <HomeScreenSaveNotice
        saveFailure={Option.fromNullable(reset.error).pipe(Option.map(saveFailureOf))}
      />
      <p className="text-body-3">
        Reset your home screen to start again with the apps that came with your server. Apps stay
        set up on your server.
      </p>
      <button
        type="button"
        className={cn('button-2', 'outline', styles['reset-home-screen__button'])}
        disabled={isSaving}
        onClick={() => {
          setConfirming(true)
        }}
      >
        {reset.isPending ? 'Resetting your home screen…' : 'Reset home screen'}
      </button>
      <ConfirmDialog
        open={confirming}
        title="Reset your home screen?"
        confirmLabel="Reset home screen"
        destructive
        pending={false}
        onConfirm={() => {
          setConfirming(false)
          reset.mutate()
        }}
        onCancel={() => {
          setConfirming(false)
        }}
      >
        Your home screen’s apps, bookmarks and the apps you chose to keep off it are cleared. It
        starts again with the apps that came with your server, and Home offers the other apps set up
        on your server again. Apps stay set up on your server. This can’t be undone.
      </ConfirmDialog>
    </div>
  )
}

export { ResetHomeScreen }
