import { launchUrlOf, whatAddingTrustsOf } from '@wildflowerhealthio/apps-core-js'
import { Dialog } from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import type { JSX } from 'react'

import type { CatalogAppChange } from './catalog-app-changes.ts'
import styles from './add-app-dialog.module.css'

/** Props for {@link AddAppDialog}. */
interface AddAppDialogProps {
  readonly change: CatalogAppChange
  readonly confirmAdding: () => void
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
function AddAppDialog({ change, confirmAdding, cancelAdding }: AddAppDialogProps): JSX.Element {
  const { app, clientMetadata } = change
  const { returnHosts, launchHostIfElsewhere, scopePhrases } = whatAddingTrustsOf(
    launchUrlOf(app),
    clientMetadata
  )
  return (
    <Dialog open onClose={cancelAdding} title={`Add ${app.name}?`}>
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
    </Dialog>
  )
}

export { AddAppDialog }
