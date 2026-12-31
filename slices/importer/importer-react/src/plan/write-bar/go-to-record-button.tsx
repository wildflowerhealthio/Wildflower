import { type ImportPlan, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { prefersReducedMotion } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton, widestCountUpTo, widestLabel } from '@wildflowerhealthio/react-tundraish'
import { type Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { cardDomIdOfDecision } from '../manual-inspection-record-card-ids.ts'
import { decisionsToMakeLabel } from '../wording/plan-text.ts'
import styles from './go-to-record-button.module.css'

/** What {@link GoToRecordButton} goes to. */
interface GoToRecordButtonProps {
  /** The plan under review, which finds the record's card. */
  readonly plan: ImportPlan.Type
  /** The keys of the records a decision is waited on (`ImportPlan.keysToDecide`). */
  readonly keysToDecide: Arr.NonEmptyReadonlyArray<RecordKey.Type>
}

/**
 * "2 decisions to make", beside a waiting Import while a decision is
 * still to be made: why Import waits, and a way to the first record to
 * decide. Scrolls the card it is decided on into view, its own or its
 * same-person question's (`cardDomIdOfDecision`), smoothly unless the
 * reader asked for reduced motion, and focuses the card's first radio, or
 * its first checkbox that can be ticked, without a second scroll. It is as wide as the
 * widest count of the plan's records would make it, so a decision made
 * leaves it, and Import beside it, as wide as before.
 */
const GoToRecordButton = ({ plan, keysToDecide }: GoToRecordButtonProps): JSX.Element => {
  const handleGoToRecord = (): void => {
    const card = Option.flatMapNullable(cardDomIdOfDecision(plan, keysToDecide[0]), (domId) =>
      document.getElementById(domId)
    )
    if (Option.isNone(card)) return
    card.value.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    })
    card.value
      .querySelector<HTMLInputElement>('input[type="radio"], input[type="checkbox"]:not(:disabled)')
      ?.focus({ preventScroll: true })
  }
  return (
    <LinkButton
      className={styles['go-to-record-button']}
      onClick={handleGoToRecord}
      {...widestLabel({
        labels: [
          decisionsToMakeLabel(1),
          decisionsToMakeLabel(widestCountUpTo(plan.entries.length)),
        ],
      })}
    >
      {decisionsToMakeLabel(keysToDecide.length)}
    </LinkButton>
  )
}

export { GoToRecordButton }
