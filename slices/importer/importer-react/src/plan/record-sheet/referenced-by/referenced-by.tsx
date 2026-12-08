import type { Array as Arr } from 'effect'
import type { JSX } from 'react'

import { RecordSheetSection } from '../../record-sheet-section.tsx'
import { REFERENCED_BY_HEADING, referencedByField } from '../../wording/plan-text.ts'
import type * as SheetReferences from '../sheet-references.ts'
import styles from './referenced-by.module.css'

/** What {@link ReferencedBy} shows. */
interface ReferencedByProps {
  /** How many records reference the record, by their type and field. */
  readonly counts: Arr.NonEmptyReadonlyArray<SheetReferences.ReferrerCount>
}

/**
 * The **Referenced by** of a record's sheet: one line per type and field
 * that references the record, `MedicationRequest.subject` in mono, with how
 * many records do.
 */
const ReferencedBy = ({ counts }: ReferencedByProps): JSX.Element => (
  <RecordSheetSection heading={REFERENCED_BY_HEADING}>
    <ul className={styles['referenced-by']}>
      {counts.map(({ resourceType, field, records }) => {
        const typeAndField = referencedByField({ resourceType, field })
        return (
          <li key={typeAndField} className={styles['referenced-by__line']}>
            <span className={styles['referenced-by__field']}>{typeAndField}</span>
            <span className={styles['referenced-by__count']}>{records}</span>
          </li>
        )
      })}
    </ul>
  </RecordSheetSection>
)

export { ReferencedBy }
export type { ReferencedByProps }
