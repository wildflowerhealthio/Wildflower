import {
  launchUrlOf,
  whatAddingTrustsOf,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import { Dialog } from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import type { JSX } from 'react'

import type { CatalogAppChange } from './catalog-app-changes.ts'
import styles from './add-app-dialog.module.css'

/** Props for {@link AddAppDialog}. */
interface AddAppDialogProps {
  /** The add to confirm; the dialog is open while there is one. */
  readonly changeToConfirm: Option.Option<CatalogAppChange>
  readonly confirmAdding: (change: CatalogAppChange) => void
  readonly cancelAdding: () => void
}

/**
 * Asks the Owner to confirm adding an app, saying what adding trusts it
 * with, read from the metadata Add will send: where it may send them back
 * after sign-in (each host, and where it starts from when that is none of
 * them), what it may ask for, and that the server won't ask again whether it
 * is a new app. The catalog's own prose is not shown: it is what an entry
 * dressed up as another app would get right. Browse apps and a home-screen
 * tile that needs adding both ask with it.
 */
function AddAppDialog({
  changeToConfirm,
  confirmAdding,
  cancelAdding,
}: AddAppDialogProps): JSX.Element {
  // Stays mounted, as `ConfirmDialog` does: `Dialog` puts focus back on the
  // pressed button only when it closes, never when it is unmounted open.
  return (
    <Dialog
      open={Option.isSome(changeToConfirm)}
      onClose={cancelAdding}
      title={changeToConfirm.pipe(
        Option.map(({ app }) => `Add ${app.name}?`),
        Option.getOrElse(() => '')
      )}
    >
      {changeToConfirm.pipe(
        Option.map((change) => (
          <AddAppQuestion
            key="question"
            change={change}
            confirmAdding={() => {
              confirmAdding(change)
            }}
            cancelAdding={cancelAdding}
          />
        )),
        Option.getOrNull
      )}
    </Dialog>
  )
}

/** Props for {@link AddAppQuestion}. */
interface AddAppQuestionProps {
  readonly change: CatalogAppChange
  readonly confirmAdding: () => void
  readonly cancelAdding: () => void
}

/** What adding `change`'s app trusts it with, over Add and Cancel. */
function AddAppQuestion({ change, confirmAdding, cancelAdding }: AddAppQuestionProps): JSX.Element {
  const { app, clientMetadata } = change
  const { returnHosts, launchHostIfElsewhere, scopePhrases } = whatAddingTrustsOf(
    launchUrlOf(app),
    clientMetadata
  )
  return (
    <>
      <div className={styles['add-app-dialog__body']}>
        <p className="text-body-2">After you sign in to it, it will send you back to:</p>
        <ul className={styles['add-app-dialog__list']}>
          {returnHosts.map((host) => (
            <li key={host}>{host}</li>
          ))}
        </ul>
        {launchHostIfElsewhere.pipe(
          Option.map((launchHost) => (
            <p key="elsewhere" className="text-body-2">
              It starts from {launchHost}, which isn’t one of these.
            </p>
          )),
          Option.getOrNull
        )}
        {Array.isNonEmptyReadonlyArray(scopePhrases) ? (
          <>
            <p className="text-body-2">It will be able to ask for:</p>
            <ul className={styles['add-app-dialog__list']}>
              {scopePhrases.map((phrase) => (
                <li key={phrase}>{phrase}</li>
              ))}
            </ul>
          </>
        ) : null}
        <p className="text-body-2">Your server won’t ask you again whether this is a new app.</p>
      </div>
      <div className={styles['add-app-dialog__buttons']}>
        <button type="button" className="button-2 filled" onClick={confirmAdding}>
          Add
        </button>
        <button type="button" className="button-2 outline" onClick={cancelAdding}>
          Cancel
        </button>
      </div>
    </>
  )
}

export { AddAppDialog }
