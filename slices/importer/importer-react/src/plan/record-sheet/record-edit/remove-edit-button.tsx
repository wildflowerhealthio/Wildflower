import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { ConfirmDialog, LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useState } from 'react'
import { flushSync } from 'react-dom'

import { useImportActions } from '../../import-actions-context.ts'
import {
  REMOVE_EDIT_LABEL,
  REMOVE_EDIT_LOSS_LINE,
  REMOVE_EDIT_QUESTION,
} from '../../wording/plan-text.ts'

/** What {@link RemoveEditButton} removes, and where focus goes once it has. */
interface RemoveEditButtonProps {
  /** The key of the edited record. */
  readonly recordKey: RecordKey.Type
  /**
   * The edit's removal is asked for, and the confirm closed: move focus, or
   * say where it goes, since the button goes once the removal is applied,
   * after the import action returns.
   */
  readonly onRemoved: () => void
}

/**
 * **Remove edit**: a link that asks first, "Remove your edit?" over "What
 * you typed will be lost.", and on **Remove edit** takes the record's edit away (the
 * import's `setRecordEdit` with `None`, `useImportActions`). The confirm
 * closes first, so the page is no longer inert, then `onRemoved` moves
 * focus, since the button goes with the edit. A record is edited, or those
 * merged with it are, never both, so this removes no edit but its own and
 * the import asks nothing more. Cancel changes nothing.
 */
const RemoveEditButton = ({ recordKey, onRemoved }: RemoveEditButtonProps): JSX.Element => {
  const { setRecordEdit } = useImportActions()
  const [isAsking, setAsking] = useState(false)
  const handleConfirm = (): void => {
    flushSync(() => {
      setAsking(false)
    })
    void setRecordEdit(recordKey, Option.none())
    onRemoved()
  }
  return (
    <>
      <LinkButton
        onClick={() => {
          setAsking(true)
        }}
      >
        {REMOVE_EDIT_LABEL}
      </LinkButton>
      <ConfirmDialog
        open={isAsking}
        title={REMOVE_EDIT_QUESTION}
        confirmLabel={REMOVE_EDIT_LABEL}
        destructive
        pending={false}
        onConfirm={handleConfirm}
        onCancel={() => {
          setAsking(false)
        }}
      >
        {REMOVE_EDIT_LOSS_LINE}
      </ConfirmDialog>
    </>
  )
}

export { RemoveEditButton }
