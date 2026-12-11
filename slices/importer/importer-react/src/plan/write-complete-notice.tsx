import type { BatchAsRead } from '@wildflowerhealthio/importer-core/domain'
import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { ItemList, Notice } from '@wildflowerhealthio/react-tundraish'
import { type JSX, useId } from 'react'

import { fileSetLinesOf } from './file-set-lines.ts'
import { COMPLETE_HEADING, completeLine, IMPORT_MORE_FILES_LABEL } from './wording/plan-text.ts'
import styles from './write-complete-notice.module.css'

/** What {@link WriteCompleteNotice} shows and does. */
interface WriteCompleteNoticeProps {
  /** The totals of the plan that was written. */
  readonly totals: PlanTotals.Type
  /** The batch as read, whose file sets the lines are titled from. */
  readonly batch: Pick<BatchAsRead, 'fileSets'>
  /** Import more files: the screen empties its staged batch and starts over. */
  readonly onImportMoreFiles: () => void
}

/**
 * Said once the plan is written: the page's heading, then a success notice
 * of how many records were created, updated and linked, with a way to import
 * more files, then what became of each file set's records: the set titled
 * as the plan titles it, its format over its files' names, and the line the
 * summary card gave it.
 */
const WriteCompleteNotice = ({
  totals,
  batch,
  onImportMoreFiles,
}: WriteCompleteNoticeProps): JSX.Element => {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className={styles['write-complete-notice']}>
      <h2 id={headingId} className={styles['write-complete-notice__heading']}>
        {COMPLETE_HEADING}
      </h2>
      <Notice
        tone="success"
        action={{ label: IMPORT_MORE_FILES_LABEL, onClick: onImportMoreFiles }}
      >
        {completeLine(totals.overall)}
      </Notice>
      {/* Not the section's child: ItemList squares a list's corners against a sibling list in the same section. */}
      <div>
        <ItemList
          maxLines={null}
          items={fileSetLinesOf(totals, batch).map(({ key, title, line }) => ({
            id: key,
            title: title.formatTitle,
            subtitle: (
              <>
                <span className={styles['write-complete-notice__file-names']}>
                  {title.fileNames}
                </span>
                <span className={styles['write-complete-notice__file-line']}>{line}</span>
              </>
            ),
          }))}
        />
      </div>
    </section>
  )
}

export { WriteCompleteNotice }
export type { WriteCompleteNoticeProps }
