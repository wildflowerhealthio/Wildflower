import type { RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { type JSX, type RefObject, useId } from 'react'

import type * as PlanPageMemo from '../plan-page-memo.ts'
import {
  DECIDED_AUTOMATICALLY_HEADING,
  DECIDED_AUTOMATICALLY_KICKER,
  decidedAutomaticallyLine,
} from '../wording/plan-text.ts'
import type { ReferencedRecords } from '../wording/row-text.ts'
import { useWriteInFlight } from '../write-in-flight-context.ts'
import * as AutomaticChoiceSections from './automatic-choice-sections.ts'
import { FileSetSection } from './file-set-section/file-set-section.tsx'
import { PeopleSection } from './people-section/people-section.tsx'
import { useAutomaticChoiceRecords } from './use-automatic-choice-records.ts'
import styles from './automatic-choice-records.module.css'

/** What {@link AutomaticChoiceRecords} shows and does. */
interface AutomaticChoiceRecordsProps {
  readonly review: Review
  /** What the page made of each record of the read (`usePlanPageMemo`). */
  readonly planPageMemo: PlanPageMemo.Type
  /** Every record of the review's resolution, titled once (`useReferencedRecords`). */
  readonly referencedRecords: ReferencedRecords
  /** Each file set's settings as the reviewer last set them. */
  readonly requestedSettings: RequestedSettings.Type
  /** Put on the section's heading, which is focusable from script: where focus goes when a record's sheet closes and its row is no longer shown. */
  readonly headingRef: RefObject<HTMLHeadingElement | null>
}

/**
 * The records that need no decision (`useAutomaticChoiceRecords`), under a
 * divider, the kicker, the heading and how many there are, when there are
 * any, and how many more a same-person question's answer decides: the
 * people, then one section per file set, with its notes and its
 * Settings. Nothing when there is no section. While the write is
 * in flight one `<fieldset disabled>` disables every control in it, the
 * settings among them.
 */
const AutomaticChoiceRecords = ({
  review,
  planPageMemo,
  referencedRecords,
  requestedSettings,
  headingRef,
}: AutomaticChoiceRecordsProps): JSX.Element | null => {
  const writeInFlight = useWriteInFlight()
  const { sections, recordCount, askedWhetherSamePerson } = useAutomaticChoiceRecords(
    planPageMemo,
    review,
    referencedRecords
  )
  const headingDomId = useId()
  if (AutomaticChoiceSections.isEmpty(sections)) return null
  return (
    <section aria-labelledby={headingDomId} className={styles['automatic-choice-records']}>
      <div className={styles['automatic-choice-records__heading']}>
        <span className={cn('text-label-2', styles['automatic-choice-records__kicker'])}>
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
        {recordCount === 0 ? null : (
          <p className={styles['automatic-choice-records__line']}>
            {decidedAutomaticallyLine({
              records: recordCount - askedWhetherSamePerson,
              askedWhetherSamePerson,
            })}
          </p>
        )}
      </div>
      <fieldset
        disabled={writeInFlight}
        aria-labelledby={headingDomId}
        className={styles['automatic-choice-records__sections']}
      >
        <PeopleSection
          rowsByResourceType={sections.people}
          now={review.readAt}
          batch={review}
          plan={review.plan}
        />
        {sections.fileSets.map((section) => (
          <FileSetSection
            key={section.fileSet.id}
            section={section}
            requestedSettings={requestedSettings}
            now={review.readAt}
            batch={review}
            plan={review.plan}
          />
        ))}
      </fieldset>
    </section>
  )
}

export { AutomaticChoiceRecords }
