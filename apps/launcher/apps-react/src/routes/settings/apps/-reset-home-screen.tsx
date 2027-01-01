import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ConfirmDialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useEffect, useRef, useState } from 'react'

import {
  type HomeScreenSaveFailure,
  saveFailureOf,
} from '../../../home-screen/home-screen-changes.ts'
import { HomeScreenSaveNotice } from '../../../home-screen/home-screen-save-notice.tsx'
import styles from './-reset-home-screen.module.css'

/**
 * Reset home screen: after a confirmation, `resetHomeScreen`, which puts
 * the home screen back to the one a first run writes. Why a reset failed is
 * said above its button, which focus then goes back to once it can be
 * pressed again; asking again clears it.
 */
function ResetHomeScreen({
  resetHomeScreen,
  isSaving,
}: {
  /** Resets the home screen, failing with why it wasn't. */
  readonly resetHomeScreen: () => Promise<unknown>
  /** Whether any change to the home screen is being saved on this page, a reset among them. */
  readonly isSaving: boolean
}): JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const [resetFailure, setResetFailure] = useState(Option.none<HomeScreenSaveFailure>())
  // A failed reset disabled the button, dropping focus: it goes back there
  // once the button is enabled again.
  const buttonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (Option.isSome(resetFailure) && !isSaving) buttonRef.current?.focus()
  }, [resetFailure, isSaving])
  return (
    <div className={styles['reset-home-screen']}>
      <HomeScreenSaveNotice saveFailure={resetFailure} />
      <p className="text-body-3">
        Reset your home screen to start again with the apps that came with your server. Apps stay
        set up on your server.
      </p>
      <button
        ref={buttonRef}
        type="button"
        className={cn('button-2', 'outline', styles['reset-home-screen__button'])}
        disabled={isSaving}
        onClick={() => {
          setResetFailure(Option.none())
          setConfirming(true)
        }}
      >
        Reset home screen
      </button>
      <ConfirmDialog
        open={confirming}
        title="Reset your home screen?"
        confirmLabel="Reset home screen"
        destructive
        pending={isSaving}
        onConfirm={() => {
          setConfirming(false)
          resetHomeScreen().catch((failure: unknown) => {
            setResetFailure(Option.some(saveFailureOf(failure)))
          })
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
