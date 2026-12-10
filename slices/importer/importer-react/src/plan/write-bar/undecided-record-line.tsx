import {
  ImportPlan,
  IncomingRecord,
  type RecordKey,
} from '@wildflowerhealthio/importer-core/domain'
import { type DateTime, Option } from 'effect'
import type { JSX } from 'react'

import { undecidedRecordLine } from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import styles from './undecided-record-line.module.css'

/** What {@link UndecidedRecordLine} says. */
interface UndecidedRecordLineProps {
  /** The plan under review, which holds the record. */
  readonly plan: ImportPlan.Type
  /** When the plan was read: the instant a person's name in use is judged at. */
  readonly readAt: DateTime.DateTime
  /** The key of the first record that has no choice. */
  readonly undecidedKey: RecordKey.Type
  /** Its DOM id: Import, after it, is described by it. */
  readonly sentenceId: string
}

/**
 * The write bar's sentence while a record has no choice, naming it: "Select
 * a Patient record for Tyra Banks from a.har.", empty when the plan does not
 * hold it so Import's description still has its target.
 */
const UndecidedRecordLine = ({
  plan,
  readAt,
  undecidedKey,
  sentenceId,
}: UndecidedRecordLineProps): JSX.Element => (
  <p id={sentenceId} role="status" className={styles['undecided-record-line']}>
    {ImportPlan.get(plan, undecidedKey).pipe(
      Option.map(({ record }) =>
        undecidedRecordLine({
          resourceType: IncomingRecord.resourceTypeOf(record),
          title: RecordText.titleOf(readAt, record),
          fileTitle: RecordText.fileTitleOf(record),
        })
      ),
      Option.getOrNull
    )}
  </p>
)

export { UndecidedRecordLine }
export type { UndecidedRecordLineProps }
