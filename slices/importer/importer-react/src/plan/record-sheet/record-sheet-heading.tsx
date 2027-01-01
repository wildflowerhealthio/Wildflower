import { RecordReviewed } from '@wildflowerhealthio/importer-core/domain'
import { Chip } from '@wildflowerhealthio/react-tundraish'
import type { JSX, Ref } from 'react'

import { CHANGED_CHIP, editChipOf } from '../wording/plan-text.ts'
import * as ReasonTag from '../wording/reason-tag.ts'
import styles from './record-sheet-heading.module.css'

/** What {@link RecordSheetHeading} shows. */
interface RecordSheetHeadingProps {
  /** The record's title, which its sections name it by. */
  readonly title: string
  /** The record as reviewed, which its Changed and Edited or Combined chips read. */
  readonly record: RecordReviewed.Type
  /** The title of the file the record is listed under (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
  /** How many records are combined into it, which its edit chip reads (`editChipOf`). */
  readonly recordsCombinedIntoIt: number
  /** The title's element, focusable from script, which focus goes to when what had it is gone. */
  readonly ref: Ref<HTMLHeadingElement>
}

/**
 * The head of a record's sheet: the record's title, with a Changed chip
 * once the reviewer changed its choice and an Edited chip once it is edited
 * (Combined for one with records combined into it, `editChipOf`), over the
 * file it is listed under.
 */
const RecordSheetHeading = ({
  title,
  record,
  fileTitle,
  recordsCombinedIntoIt,
  ref,
}: RecordSheetHeadingProps): JSX.Element => (
  <div className={styles['record-sheet-heading']}>
    <div className={styles['record-sheet-heading__titles']}>
      <h3 ref={ref} tabIndex={-1} className={styles['record-sheet-heading__title']}>
        {title}
      </h3>
      {ReasonTag.isChangedFromSuggestion(record) ? <Chip>{CHANGED_CHIP}</Chip> : null}
      {RecordReviewed.isEdited(record) ? <Chip>{editChipOf(recordsCombinedIntoIt)}</Chip> : null}
    </div>
    <span className={styles['record-sheet-heading__file']}>{fileTitle}</span>
  </div>
)

export { RecordSheetHeading }
