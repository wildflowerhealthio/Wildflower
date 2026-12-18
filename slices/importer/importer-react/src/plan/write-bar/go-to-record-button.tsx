import {
  type ImportPlan,
  type RecordKey,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { prefersReducedMotion } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton, WidestLabel } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Option } from 'effect'
import { type JSX, useMemo } from 'react'

import { manualInspectionRecordCardDomIdOf } from '../manual-inspection-record-card-ids.ts'
import { needsADecisionLabel } from '../wording/plan-text.ts'
import styles from './go-to-record-button.module.css'

/** What {@link GoToRecordButton} goes to. */
interface GoToRecordButtonProps {
  /** The plan under review, which finds the record's card. */
  readonly plan: ImportPlan.Type
  /** The keys of the records that have no choice, in plan order. */
  readonly undecided: Arr.NonEmptyReadonlyArray<RecordKey.Type>
}

/**
 * "2 records need a decision", beside a waiting Import while a record has no
 * choice: why Import waits, and a way to the first such record. Scrolls its
 * card into view, smoothly unless the reader asked for reduced motion, and
 * focuses its first radio without a second scroll. It is as wide as it
 * would be with every record the plan left undecided still undecided, so a
 * decision made leaves it, and Import beside it, as wide as before.
 */
const GoToRecordButton = ({ plan, undecided }: GoToRecordButtonProps): JSX.Element => {
  const mostUndecided = useMemo(
    () =>
      Arr.countBy(plan.entries, (entry) => Option.isNone(RecordReviewed.suggestedChoiceOf(entry))),
    [plan]
  )
  const handleGoToRecord = (): void => {
    const card = Option.flatMapNullable(
      manualInspectionRecordCardDomIdOf(plan, undecided[0]),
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
      <WidestLabel alternates={[needsADecisionLabel(1), needsADecisionLabel(mostUndecided)]}>
        {needsADecisionLabel(undecided.length)}
      </WidestLabel>
    </LinkButton>
  )
}

export { GoToRecordButton }
