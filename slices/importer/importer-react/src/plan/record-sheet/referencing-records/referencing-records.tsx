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
import type * as SheetReferences from '../sheet-references.ts'
import { useReferencingRecords } from './use-referencing-records.ts'
import styles from './referencing-records.module.css'

/** What {@link ReferencingRecords} shows. */
interface ReferencingRecordsProps {
  /** The record the sheet is open for, as the review resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** The records that reference it, with the fields they do so in (`useSheetReferences`). */
  readonly referrers: readonly SheetReferences.Referrer[]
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
 * (`referencingRecordsOf`).
 */
const ReferencingRecords = ({
  resolved,
  referrers,
  title,
}: ReferencingRecordsProps): JSX.Element | null =>
  useReferencingRecords(resolved, referrers).pipe(
    Option.map(({ withoutLinkedPatient, listed, more }) => (
      <RecordSheetSection key="referencing-records" heading={REFERENCING_RECORDS_HEADING}>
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
    )),
    Option.getOrNull
  )

export { ReferencingRecords }
export type { ReferencingRecordsProps }
