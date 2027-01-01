import { type ImportPlan, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { LinkButton, widestCountUpTo, widestLabel } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { goToCard } from '../go-to-card.ts'
import {
  manualInspectionRecordCardDomIdOf,
  samePersonQuestionCardDomIdOf,
} from '../manual-inspection-record-card-ids.ts'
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
 * still to be made: why Import waits, and a way to the first card to decide
 * on (`goToCard`): a same-person question's when one waits, since those are
 * listed first, else the first record's. It is as wide as the
 * widest count of the plan's records would make it, so a decision made
 * leaves it, and Import beside it, as wide as before.
 */
const GoToRecordButton = ({ plan, keysToDecide }: GoToRecordButtonProps): JSX.Element => {
  const handleGoToRecord = (): void => {
    const questionCardDomId = Arr.findFirst(keysToDecide, (key) =>
      samePersonQuestionCardDomIdOf(plan, key)
    )
    const cardDomId = Option.orElse(questionCardDomId, () =>
      manualInspectionRecordCardDomIdOf(plan, keysToDecide[0])
    )
    if (Option.isSome(cardDomId)) goToCard(cardDomId.value)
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
