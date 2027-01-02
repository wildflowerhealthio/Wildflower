import { useRouteContext } from '@tanstack/react-router'
import {
  ResetNeedsWiderSignIn,
  useResetAccessMutation,
  type ResetAccessVariables,
} from '@wildflowerhealthio/authorization-react'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { ConfirmDialog, ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Match, Option } from 'effect'
import type { JSX } from 'react'
import { useId, useState } from 'react'

import type { RouterContext } from './router-context.ts'
import styles from './start-over-section.module.css'

/** How far a reset goes: `approvals` or `approvals_and_apps`. */
type AccessReset = ResetAccessVariables['reset']

/** What the confirm dialog for `reset` is titled. */
const resetTitle = (reset: AccessReset): string =>
  Match.value(reset).pipe(
    Match.when('approvals', () => 'Reset Approvals'),
    Match.when('approvals_and_apps', () => 'Reset Approvals and Apps'),
    Match.exhaustive
  )

/** What the confirm dialog for `reset` says is lost. */
const resetConsequences = (reset: AccessReset): string =>
  Match.value(reset).pipe(
    Match.when(
      'approvals',
      () =>
        'Every approval is forgotten, and every app, device and other browser is signed out now. Apps stay set up, and each asks you again at its next sign-in. This page signs in again.'
    ),
    Match.when(
      'approvals_and_apps',
      () =>
        'Every approval is forgotten, every app, device and other browser is signed out now, and every app set up on the server is removed, whether you added it or it came with the server. The App Catalog and Server Docs can be restored from the launcher’s settings; any other app is added again from the App Catalog. An app that signs in through a browser can instead ask you as a new app the next time it signs in; one that signs in with a code shown on a device has to be added again first. This page signs in again.'
    ),
    Match.exhaustive
  )

/**
 * The access page's last section, "Start over": the two resets of the
 * server's access, each behind a confirm dialog that says what is lost.
 * Neither touches the records on the server.
 *
 * A reset ends this page's bearer with every other token issued to a client,
 * so once it lands the page's next request is a `401` and the page signs in
 * again; this browser's
 * session is kept, to approve that sign-in. One reset at a time: both
 * buttons are held while one is in flight. The dialog closes once the reset
 * settles either way, so a failure shows above the buttons rather than behind
 * the modal: a token from before this app asked for a reset's scopes says so,
 * with a sign-in again that asks the server to show its limited page again
 * (`boot.ts`'s `signInAgainToAllowMore`), so the consent card, or a paired
 * browser's request to be allowed more, can grant them; any other failure
 * shows in the error banner.
 */
const StartOverSection = (): JSX.Element => {
  const mutation = useResetAccessMutation()
  const signInAgainToAllowMore = useRouteContext({
    from: '__root__',
    select: (context: RouterContext) => context.signInAgainToAllowMore,
  })
  const [confirmReset, setConfirmReset] = useState<AccessReset | null>(null)
  const titleId = useId()
  const needsWiderSignIn = unwrapFiberFailure(mutation.error) instanceof ResetNeedsWiderSignIn

  const reset = (chosenReset: AccessReset): void => {
    mutation.mutate(
      { reset: chosenReset },
      {
        onSettled: () => {
          setConfirmReset(null)
        },
      }
    )
  }

  return (
    <section className={styles['start-over-section']} aria-labelledby={titleId}>
      <h3 id={titleId} className="text-label-3">
        Start over
      </h3>
      <p className="text-body-3">
        Start the server’s access over. The records on the server stay as they are.
      </p>
      {needsWiderSignIn ? (
        <div className={styles['start-over-section__sign-in-again']} role="alert">
          <p className="text-body-3">
            This page needs to sign in again before it may start the server’s access over.
          </p>
          <button type="button" className="button-2 filled" onClick={signInAgainToAllowMore}>
            Sign in again
          </button>
        </div>
      ) : (
        <ErrorBanner error={mutation.error} />
      )}
      <div className={styles['start-over-section__buttons']}>
        <button
          type="button"
          className="button-2 outline accent-red"
          disabled={mutation.isPending}
          onClick={() => {
            setConfirmReset('approvals')
          }}
        >
          Reset approvals
        </button>
        <button
          type="button"
          className="button-2 outline accent-red"
          disabled={mutation.isPending}
          onClick={() => {
            setConfirmReset('approvals_and_apps')
          }}
        >
          Reset approvals and apps
        </button>
      </div>
      <ConfirmDialog
        open={confirmReset !== null}
        title={Option.fromNullable(confirmReset).pipe(Option.map(resetTitle), Option.getOrNull)}
        confirmLabel="Reset"
        destructive
        pending={mutation.isPending}
        onConfirm={() => {
          if (confirmReset !== null) reset(confirmReset)
        }}
        onCancel={() => {
          setConfirmReset(null)
        }}
      >
        {Option.fromNullable(confirmReset).pipe(Option.map(resetConsequences), Option.getOrNull)}
      </ConfirmDialog>
    </section>
  )
}

export { StartOverSection }
