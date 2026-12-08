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
import type * as RecordSheetSections from '../record-sheet-sections.ts'
import styles from './referencing-records.module.css'

/** What {@link ReferencingRecords} shows. */
interface ReferencingRecordsProps extends RecordSheetSections.ReferencingRecordsSection {
  /** The title of the record not added, which its referrers show it by. */
  readonly title: string
}

/**
 * The **Referencing records** of a record's sheet, while the record is not
 * added: the first records that reference it, each with what it keeps of
 * it in each field that references it, then how many more records there
 * are. Over them, for a Patient, a warning of how many records are left
 * with a subject that is no linked Patient record
 * (`RecordSheetSections.ReferencingRecordsSection`).
 */
const ReferencingRecords = ({
  title,
  withoutLinkedPatient,
  listed,
  more,
}: ReferencingRecordsProps): JSX.Element => (
  <RecordSheetSection heading={REFERENCING_RECORDS_HEADING}>
    {withoutLinkedPatient.pipe(
      Option.map((records) => (
        <p key="warning" role="note" className={styles['referencing-records__warning']}>
          {noLinkedPatientWarning(records)}
        </p>
      )),
      Option.getOrNull
    )}
    <ul className={styles['referencing-records']}>
      {listed.map(({ record, fields }) => (
        <li key={recordKeyText(record.key)} className={styles['referencing-records__record']}>
          <span className={styles['referencing-records__title']}>{record.title}</span>
          {fields.map((field) => (
            <span key={field} className={styles['referencing-records__kept']}>
              {referencingRecordLine({ field, title })}
            </span>
          ))}
        </li>
      ))}
    </ul>
    {more.pipe(
      Option.map((records) => (
        <span key="more" className={styles['referencing-records__more']}>
          {andMoreLine(records)}
        </span>
      )),
      Option.getOrNull
    )}
  </RecordSheetSection>
)

export { ReferencingRecords }
export type { ReferencingRecordsProps }
