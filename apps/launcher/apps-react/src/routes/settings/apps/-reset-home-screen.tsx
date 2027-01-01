import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ConfirmDialog } from '@wildflowerhealthio/react-tundraish'
import type { Option } from 'effect'
import { type JSX, useEffect, useRef, useState } from 'react'

import { hiddenEntriesPhraseOf } from '../../../home-screen/hidden-entries-phrase.ts'
import type { HomeScreenSaveFailure } from '../../../home-screen/home-screen-changes.ts'
import { HomeScreenSaveNotice } from '../../../home-screen/home-screen-save-notice.tsx'
import styles from './-reset-home-screen.module.css'

/**
 * Reset home screen: after a confirmation, `resetHomeScreen`, which puts
 * the home screen back to the one a first run writes. The confirmation
 * names the hidden entries of a newer launcher, when there are any, since
 * those go too. Why a reset failed (`resetFailure`) is said above its
 * button, naming the reset, and focus then goes back to the button, once,
 * when it can be pressed again; asking again clears it, as does the page's
 * next change.
 */
function ResetHomeScreen({
  resetHomeScreen,
  resetFailure,
  dismissResetFailure,
  hiddenEntryCount,
  isSaving,
}: {
  /** Resets the home screen, failing when it wasn't. */
  readonly resetHomeScreen: () => Promise<unknown>
  /** Why the last reset was not saved, until the page's next change or reset. */
  readonly resetFailure: Option.Option<HomeScreenSaveFailure>
  readonly dismissResetFailure: () => void
  /** How many entries of the home screen, a newer launcher's, this build hides. */
  readonly hiddenEntryCount: number
  /** Whether any change to the home screen is being saved on this page, a reset among them. */
  readonly isSaving: boolean
}): JSX.Element {
  const [confirming, setConfirming] = useState(false)
  // A failed reset disabled the button, dropping focus: it goes back there
  // once, after the first render with the button enabled again.
  const buttonRef = useRef<HTMLButtonElement>(null)
  const focusesButtonNext = useRef(false)
  useEffect(() => {
    if (!focusesButtonNext.current || isSaving) return
    focusesButtonNext.current = false
    buttonRef.current?.focus()
  })
  const hiddenEntriesCleared =
    hiddenEntryCount === 0
      ? ''
      : ` The ${hiddenEntriesPhraseOf(hiddenEntryCount)}, hidden here, ${hiddenEntryCount === 1 ? 'goes' : 'go'} too.`
  const whatResetClears = `Your home screen’s apps, bookmarks and the apps you chose to keep off it are cleared.${hiddenEntriesCleared} It starts again with the apps that came with your server, and Home offers the other apps set up on your server again. Apps stay set up on your server. This can’t be undone.`
  return (
    <div className={styles['reset-home-screen']}>
      <HomeScreenSaveNotice saveFailure={resetFailure} failedAct="reset" />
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
          dismissResetFailure()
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
          resetHomeScreen().catch(() => {
            focusesButtonNext.current = true
          })
        }}
        onCancel={() => {
          setConfirming(false)
        }}
      >
        {whatResetClears}
      </ConfirmDialog>
    </div>
  )
}

export { ResetHomeScreen }
