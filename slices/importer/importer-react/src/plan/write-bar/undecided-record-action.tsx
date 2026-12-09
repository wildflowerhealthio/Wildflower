import {
  ImportPlan,
  IncomingRecord,
  type RecordKey,
} from '@wildflowerhealthio/importer-core/domain'
import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { prefersReducedMotion } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type JSX, useId } from 'react'

import { manualInspectionRecordCardDomIdOf } from '../manual-inspection-record-card-ids.ts'
import { GO_TO_RECORD_LABEL, writeButtonLabel, undecidedRecordLine } from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import { WriteButton } from './write-button.tsx'
import styles from './undecided-record-action.module.css'

/** What {@link UndecidedRecordAction} shows and does. */
interface UndecidedRecordActionProps {
  /** The plan under review, which holds the record and finds its card. */
  readonly plan: ImportPlan.Type
  /** When the plan was read: the instant a person's name in use is judged at. */
  readonly readAt: DateTime.DateTime
  /** The key of the first record that has no choice. */
  readonly undecidedKey: RecordKey.Type
  /** The plan's counts, which the disabled Import says. */
  readonly overall: PlanTotals.Counts
}

/**
 * The write bar while a record has no choice: the line naming it, "Select
 * a Patient record for Tyra Banks from a.har.", when the plan holds it; Go
 * to record, which scrolls its card into view, smoothly unless the reader
 * asked for reduced motion, and focuses its first radio without a second
 * scroll; and a disabled Import the line describes. Below 768px only the
 * part holding Import sticks.
 */
const UndecidedRecordAction = ({
  plan,
  readAt,
  undecidedKey,
  overall,
}: UndecidedRecordActionProps): JSX.Element => {
  const sentenceId = useId()
  const undecidedLine = Option.map(ImportPlan.get(plan, undecidedKey), ({ record }) =>
    undecidedRecordLine({
      resourceType: IncomingRecord.resourceTypeOf(record),
      title: RecordText.titleOf(readAt, record),
      fileTitle: RecordText.fileTitleOf(record),
    })
  )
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
    <>
      <div className={styles['undecided-record-action']}>
        {undecidedLine.pipe(
          Option.map((line) => (
            <p
              key="undecided"
              id={sentenceId}
              role="status"
              className={styles['undecided-record-action__line']}
            >
              {line}
            </p>
          )),
          Option.getOrNull
        )}
        <LinkButton
          className={styles['undecided-record-action__go-to-record']}
          onClick={handleGoToRecord}
        >
          {GO_TO_RECORD_LABEL}
        </LinkButton>
      </div>
      <WriteButton
        label={writeButtonLabel(overall)}
        disabled
        writeInFlight={false}
        sentenceId={sentenceId}
      />
    </>
  )
}

export { UndecidedRecordAction }
export type { UndecidedRecordActionProps }
