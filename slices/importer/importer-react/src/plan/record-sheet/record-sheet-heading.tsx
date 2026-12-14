import { type PlanEntry, RecordDecision } from '@wildflowerhealthio/importer-core/domain'
import { Chip } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX, Ref } from 'react'

import { CHANGED_CHIP, EDITED_CHIP } from '../wording/plan-text.ts'
import styles from './record-sheet-heading.module.css'

/** What {@link RecordSheetHeading} shows. */
interface RecordSheetHeadingProps {
  /** The record's title, which its sections name it by. */
  readonly title: string
  /** The record's entry in the plan. */
  readonly entry: PlanEntry.Type
  /** The title of the file the record is listed under (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
  /** The title's element, focusable from script, which focus goes to when what had it is gone. */
  readonly ref: Ref<HTMLHeadingElement>
}

/**
 * The head of a record's sheet: the record's title, with a Changed chip
 * once the reviewer changed its choice and an Edited chip once they edited
 * it, over the file it is listed under.
 */
const RecordSheetHeading = ({
  title,
  entry,
  fileTitle,
  ref,
}: RecordSheetHeadingProps): JSX.Element => (
  <div className={styles['record-sheet-heading']}>
    <div className={styles['record-sheet-heading__titles']}>
      <h3 ref={ref} tabIndex={-1} className={styles['record-sheet-heading__title']}>
        {title}
      </h3>
      {RecordDecision.isChanged(entry) ? <Chip>{CHANGED_CHIP}</Chip> : null}
      {Option.isSome(entry.edit) ? <Chip>{EDITED_CHIP}</Chip> : null}
    </div>
    <span className={styles['record-sheet-heading__file']}>{fileTitle}</span>
  </div>
)

export { RecordSheetHeading }
export type { RecordSheetHeadingProps }
