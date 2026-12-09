import {
  ImportPlan,
  IncomingRecord,
  type RecordKey,
} from '@wildflowerhealthio/importer-core/domain'
import { prefersReducedMotion } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import type { JSX } from 'react'

import { manualInspectionRecordCardDomIdOf } from '../manual-inspection-record-card-ids.ts'
import { GO_TO_RECORD_LABEL, undecidedRecordLine } from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import styles from './undecided-record-line.module.css'

/** What {@link UndecidedRecordLine} shows and does. */
interface UndecidedRecordLineProps {
  /** The plan under review, which holds the record and finds its card. */
  readonly plan: ImportPlan.Type
  /** When the plan was read: the instant a person's name in use is judged at. */
  readonly readAt: DateTime.DateTime
  /** The key of the first record that has no choice. */
  readonly undecidedKey: RecordKey.Type
  /** The sentence's DOM id: Import, after it, is described by it. */
  readonly sentenceId: string
}

/**
 * The write bar's line while a record has no choice: the sentence naming
 * it, "Select a Patient record for Tyra Banks from a.har.", when the plan
 * holds it, and Go to record, which scrolls its card into view, smoothly
 * unless the reader asked for reduced motion, and focuses its first radio
 * without a second scroll.
 */
const UndecidedRecordLine = ({
  plan,
  readAt,
  undecidedKey,
  sentenceId,
}: UndecidedRecordLineProps): JSX.Element => {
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
    <div className={styles['undecided-record-line']}>
      {undecidedLine.pipe(
        Option.map((line) => (
          <p
            key="undecided"
            id={sentenceId}
            role="status"
            className={styles['undecided-record-line__sentence']}
          >
            {line}
          </p>
        )),
        Option.getOrNull
      )}
      <LinkButton
        className={styles['undecided-record-line__go-to-record']}
        onClick={handleGoToRecord}
      >
        {GO_TO_RECORD_LABEL}
      </LinkButton>
    </div>
  )
}

export { UndecidedRecordLine }
export type { UndecidedRecordLineProps }
