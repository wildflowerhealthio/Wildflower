import type { FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Match } from 'effect'
import { type JSX, type RefObject, useId, useMemo } from 'react'

import * as PlanSections from '../plan-sections.ts'
import {
  DECIDED_AUTOMATICALLY_HEADING,
  DECIDED_AUTOMATICALLY_KICKER,
  decidedAutomaticallyLine,
} from '../wording/plan-text.ts'
import { FileSetSection } from './file-set-section/file-set-section.tsx'
import { PeopleSection } from './people-section/people-section.tsx'
import styles from './automatic-choice-records.module.css'

/** What {@link AutomaticChoiceRecords} shows and does. */
interface AutomaticChoiceRecordsProps {
  readonly review: Review
  /** Whether the write is in flight: nothing can be changed until it settles. */
  readonly importInFlight: boolean
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** Put on the section's heading, which is focusable from script: where focus goes when a record's sheet closes and its row is no longer shown. */
  readonly headingRef: RefObject<HTMLHeadingElement | null>
}

/**
 * The records that need no decision (`PlanSections.sectionsOf`), under a
 * divider, the kicker, the heading and how many there are, when there are
 * any: the people, then one section per file set, with its notes and its
 * format's Settings. Nothing when there is no section. While the write is
 * in flight one `<fieldset disabled>` disables every control in it, the
 * settings among them.
 */
const AutomaticChoiceRecords = ({
  review,
  importInFlight,
  settings,
  headingRef,
}: AutomaticChoiceRecordsProps): JSX.Element | null => {
  const sections = useMemo(() => PlanSections.sectionsOf(review), [review])
  const headingDomId = useId()
  if (sections.length === 0) return null
  const records = PlanSections.recordCountOf(sections)
  return (
    <section aria-labelledby={headingDomId} className={styles['automatic-choice-records']}>
      <div className={styles['automatic-choice-records__heading']}>
        <span className={styles['automatic-choice-records__kicker']}>
          {DECIDED_AUTOMATICALLY_KICKER}
        </span>
        <h2
          ref={headingRef}
          id={headingDomId}
          tabIndex={-1}
          className={styles['automatic-choice-records__title']}
        >
          {DECIDED_AUTOMATICALLY_HEADING}
        </h2>
        {records === 0 ? null : (
          <p className={styles['automatic-choice-records__line']}>
            {decidedAutomaticallyLine(records)}
          </p>
        )}
      </div>
      <fieldset
        disabled={importInFlight}
        aria-labelledby={headingDomId}
        className={styles['automatic-choice-records__sections']}
      >
        {sections.map((section) =>
          Match.value(section).pipe(
            Match.tag('People', ({ groups }) => (
              <PeopleSection key="people" groups={groups} now={review.readAt} plan={review.plan} />
            )),
            Match.tag('FileSet', ({ origin, format, groups, notes, formatFileSets }) => (
              <FileSetSection
                key={FormatDecode.makeId(origin.format, origin.pickedFiles)}
                origin={origin}
                format={format}
                groups={groups}
                notes={notes}
                formatFileSets={formatFileSets}
                settings={settings}
                now={review.readAt}
                plan={review.plan}
              />
            )),
            Match.exhaustive
          )
        )}
      </fieldset>
    </section>
  )
}

export { AutomaticChoiceRecords }
export type { AutomaticChoiceRecordsProps }
