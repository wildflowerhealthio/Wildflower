import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { type JSX, useId } from 'react'

import { COMPLETE_HEADING, completeLine, IMPORT_MORE_FILES_LABEL } from './wording/plan-text.ts'
import styles from './write-complete-notice.module.css'

/** What {@link WriteCompleteNotice} shows and does. */
interface WriteCompleteNoticeProps {
  /** The totals of the plan that was written. */
  readonly totals: PlanTotals.Type
  /** Import more files: the screen empties its staged batch and starts over. */
  readonly onImportMoreFiles: () => void
}

/**
 * Said once the plan is written: the page's heading, then a success notice
 * of how many records were created, updated and linked, with a way to import
 * more files.
 */
const WriteCompleteNotice = ({
  totals,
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
    </section>
  )
}

export { WriteCompleteNotice }
export type { WriteCompleteNoticeProps }
