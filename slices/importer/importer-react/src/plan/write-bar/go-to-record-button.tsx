import { type ImportPlan, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { prefersReducedMotion } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { manualInspectionRecordCardDomIdOf } from '../manual-inspection-record-card-ids.ts'
import { GO_TO_RECORD_LABEL } from '../wording/plan-text.ts'
import styles from './go-to-record-button.module.css'

/** What {@link GoToRecordButton} goes to. */
interface GoToRecordButtonProps {
  /** The plan under review, which finds the record's card. */
  readonly plan: ImportPlan.Type
  /** The key of the first record that has no choice. */
  readonly undecidedKey: RecordKey.Type
}

/**
 * Go to record, beside a waiting Import while a record has no choice: scrolls
 * that record's card into view, smoothly unless the reader asked for reduced
 * motion, and focuses its first radio without a second scroll.
 */
const GoToRecordButton = ({ plan, undecidedKey }: GoToRecordButtonProps): JSX.Element => {
  const handleGoToRecord = (): void => {
    const card = Option.flatMapNullable(
      manualInspectionRecordCardDomIdOf(plan, undecidedKey),
      (domId) => document.getElementById(domId)
    )
    if (Option.isNone(card)) return
    card.value.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    })
    card.value
      .querySelector<HTMLInputElement>('input[type="radio"]')
      ?.focus({ preventScroll: true })
  }
  return (
    <LinkButton className={styles['go-to-record-button']} onClick={handleGoToRecord}>
      {GO_TO_RECORD_LABEL}
    </LinkButton>
  )
}

export { GoToRecordButton }
export type { GoToRecordButtonProps }
