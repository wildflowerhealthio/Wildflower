import { type ImportPlan, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { LinkButton, widestCountUpTo, widestLabel } from '@wildflowerhealthio/react-tundraish'
import type { Array as Arr } from 'effect'
import type { JSX } from 'react'

import { goToRecord } from '../go-to-record.ts'
import { needsADecisionLabel } from '../wording/plan-text.ts'
import styles from './go-to-record-button.module.css'

/** What {@link GoToRecordButton} goes to. */
interface GoToRecordButtonProps {
  /** The plan under review, whose records are the most that can need a decision. */
  readonly plan: ImportPlan.Type
  /** The keys of the records that have no choice, in plan order. */
  readonly undecided: Arr.NonEmptyReadonlyArray<RecordKey.Type>
}

/**
 * "2 records need a decision", beside a waiting Import while a record has no
 * choice: why Import waits, and a way to the first such record, a card or a
 * row (`goToRecord`). It is as wide as the
 * widest count of the plan's records would make it, so a decision made
 * leaves it, and Import beside it, as wide as before.
 */
const GoToRecordButton = ({ plan, undecided }: GoToRecordButtonProps): JSX.Element => {
  const handleGoToRecord = (): void => {
    goToRecord(undecided[0])
  }
  return (
    <LinkButton
      className={styles['go-to-record-button']}
      onClick={handleGoToRecord}
      {...widestLabel({
        labels: [needsADecisionLabel(1), needsADecisionLabel(widestCountUpTo(plan.entries.length))],
      })}
    >
      {needsADecisionLabel(undecided.length)}
    </LinkButton>
  )
}

export { GoToRecordButton }
