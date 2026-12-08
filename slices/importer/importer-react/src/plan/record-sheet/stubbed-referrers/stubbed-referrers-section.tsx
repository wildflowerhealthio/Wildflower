import type { PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import type { JSX } from 'react'

import { recordKeyText } from '../../decision-card-ids.ts'
import { RecordSheetSection } from '../../record-sheet-section.tsx'
import {
  andMoreLine,
  noLinkedPatientWarning,
  REFERENCING_RECORDS_HEADING,
  referencingRecordLine,
} from '../../wording/plan-text.ts'
import type { Referrer } from '../use-referrers.ts'
import { useStubbedReferrers } from './use-stubbed-referrers.ts'
import styles from './stubbed-referrers-section.module.css'

/** What {@link StubbedReferrersSection} shows. */
interface StubbedReferrersSectionProps {
  /** The record the sheet is open for, as the review resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** The records that reference it, with the fields they do so in (`useReferrers`). */
  readonly referrers: readonly Referrer[]
  /** The title of the record not added, which its referrers show it by. */
  readonly title: string
}

/**
 * The **Referencing records** of a record's sheet, while the record is not
 * added: the first records that reference it, each with what it keeps of
 * it in each field that references it, then how many more records there
 * are. Over them, for a Patient, a warning of how many records are left
 * with a subject that is no linked Patient record. Nothing unless the
 * record's choice is not to add it and something references it
 * (`stubbedReferrersOf`).
 */
const StubbedReferrersSection = ({
  resolved,
  referrers,
  title,
}: StubbedReferrersSectionProps): JSX.Element | null => {
  const stubbedReferrers = useStubbedReferrers(resolved, referrers)
  return stubbedReferrers.pipe(
    Option.map(({ withoutLinkedPatient, listed, more }) => (
      <RecordSheetSection key="stubbed-referrers" heading={REFERENCING_RECORDS_HEADING}>
        {withoutLinkedPatient.pipe(
          Option.map((records) => (
            <p key="warning" role="note" className={styles['stubbed-referrers-section__warning']}>
              {noLinkedPatientWarning(records)}
            </p>
          )),
          Option.getOrNull
        )}
        <ul className={styles['stubbed-referrers-section']}>
          {listed.map(({ record, fields }) => (
            <li
              key={recordKeyText(record.key)}
              className={styles['stubbed-referrers-section__record']}
            >
              <span className={styles['stubbed-referrers-section__title']}>{record.title}</span>
              {fields.map((field) => (
                <span key={field} className={styles['stubbed-referrers-section__kept']}>
                  {referencingRecordLine({ field, title })}
                </span>
              ))}
            </li>
          ))}
        </ul>
        {more.pipe(
          Option.map((records) => (
            <span key="more" className={styles['stubbed-referrers-section__more']}>
              {andMoreLine(records)}
            </span>
          )),
          Option.getOrNull
        )}
      </RecordSheetSection>
    )),
    Option.getOrNull
  )
}

export { StubbedReferrersSection }
export type { StubbedReferrersSectionProps }
