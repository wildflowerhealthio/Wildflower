import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { ImportWrite, type Review } from '@wildflowerhealthio/importer-core/review'
import type { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { Option } from 'effect'
import { type JSX, useId, useRef } from 'react'

import { ActionRequiredNotices } from '../action-required-notices.tsx'
import { IMPORT_THESE_RECORDS_HEADING, IMPORT_THESE_RECORDS_LINE } from '../wording/plan-text.ts'
import { NotCarriedOverLines } from './not-carried-over-lines.tsx'
import { NothingToWriteSentence } from './nothing-to-write-sentence.tsx'
import { SettingsNotAppliedNotice } from './settings-not-applied-notice.tsx'
import { WriteBar } from './write-bar.tsx'
import { WriteFailureNotice } from './write-failure-notice.tsx'
import styles from './write-section.module.css'

/** What {@link WriteSection} shows and does. */
interface WriteSectionProps {
  readonly review: Review
  /** Why the last write did not end in an import, when one was sent. */
  readonly writeFailure: Option.Option<WriteFailure.Type>
  /** Whether the plan shown was read under the reviewer's settings. */
  readonly settingsStatus: SettingsStatus
  /** How many of the reviewer's choices the last read again could not carry over. */
  readonly choicesNotCarriedOver: number
  /** How many of the reviewer's edits the last read again did not carry over. */
  readonly editsNotCarriedOver: number
}

/**
 * The **Import these records** section: its heading, and, while there is an
 * Import, the line saying the records are written together or not at all;
 * then the batch's
 * action-required notes, why the last write failed, settings not applied, and choices and
 * edits not carried over, each only when it has something to say, the choices and
 * edits not carried over in a live region there while they say nothing, so they are
 * announced as they come; then the
 * {@link WriteBar}, or, when nothing would be written, a sentence saying so
 * (`NothingToWriteSentence`) and no Import.
 */
const WriteSection = ({
  review,
  writeFailure,
  settingsStatus,
  choicesNotCarriedOver,
  editsNotCarriedOver,
}: WriteSectionProps): JSX.Element => {
  const headingDomId = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const isNothingToWrite = ImportWrite.isNothingToWrite(review.write)
  return (
    <section aria-labelledby={headingDomId} className={styles['write-section']}>
      <div className={styles['write-section__heading']}>
        <h2
          ref={headingRef}
          id={headingDomId}
          tabIndex={-1}
          className={styles['write-section__title']}
        >
          {IMPORT_THESE_RECORDS_HEADING}
        </h2>
        {isNothingToWrite ? null : (
          <p className={styles['write-section__line']}>{IMPORT_THESE_RECORDS_LINE}</p>
        )}
      </div>
      <ActionRequiredNotices batch={review} />
      {writeFailure.pipe(
        Option.map((failure) => (
          <WriteFailureNotice key="write-failure" review={review} failure={failure} />
        )),
        Option.getOrNull
      )}
      <SettingsNotAppliedNotice
        batch={review}
        settingsStatus={settingsStatus}
        fallbackFocus={headingRef}
      />
      <div aria-live="polite" className={styles['write-section__not-carried-over']}>
        <NotCarriedOverLines
          choicesNotCarriedOver={choicesNotCarriedOver}
          editsNotCarriedOver={editsNotCarriedOver}
        />
      </div>
      {isNothingToWrite ? (
        <NothingToWriteSentence overall={review.totals.overall} />
      ) : (
        <WriteBar review={review} settingsStatus={settingsStatus} />
      )}
    </section>
  )
}

export { WriteSection }
