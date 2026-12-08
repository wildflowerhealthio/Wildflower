import type { Array as Arr } from 'effect'
import type { JSX } from 'react'

import { recordKeyText } from './decision-card-ids.ts'
import {
  andMoreLine,
  noLinkedPatientWarning,
  REFERENCING_RECORDS_HEADING,
  referencingRecordLine,
} from './plan-text.ts'
import type * as SheetReferences from './record-sheet-references.ts'
import { RecordSheetSection } from './record-sheet-section.tsx'
import styles from './referencing-records.module.css'

/** How many referencing records the section lists before it counts the rest. */
const LISTED = 3

/** What {@link ReferencingRecords} shows. */
interface ReferencingRecordsProps {
  /** The title of the record not added, which its referrers show it by. */
  readonly title: string
  /** The records that reference it, each with the fields it does so in. */
  readonly referrers: Arr.NonEmptyReadonlyArray<SheetReferences.Referrer>
  /** How many records are left with a subject that is no linked Patient record; none for a record that is no Patient. */
  readonly withoutLinkedPatient: number
}

/**
 * The **Referencing records** of a record's sheet, while the record is not
 * added: the first records that reference it, each with what it keeps of
 * it in each field that references it, then how many more records there
 * are. Over them, for a Patient, a warning of
 * how many records are left with a subject that is no linked Patient
 * record.
 */
const ReferencingRecords = ({
  title,
  referrers,
  withoutLinkedPatient,
}: ReferencingRecordsProps): JSX.Element => {
  const more = referrers.length - LISTED
  return (
    <RecordSheetSection heading={REFERENCING_RECORDS_HEADING}>
      {withoutLinkedPatient > 0 ? (
        <p role="note" className={styles['referencing-records__warning']}>
          {noLinkedPatientWarning(withoutLinkedPatient)}
        </p>
      ) : null}
      <ul className={styles['referencing-records']}>
        {referrers.slice(0, LISTED).map(({ record, fields }) => (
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
      {more > 0 ? (
        <span className={styles['referencing-records__more']}>{andMoreLine(more)}</span>
      ) : null}
    </RecordSheetSection>
  )
}

export { ReferencingRecords }
export type { ReferencingRecordsProps }
