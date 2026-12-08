import { Option } from 'effect'
import type { JSX } from 'react'

import { RecordSheetSection } from '../../record-sheet-section.tsx'
import { REFERENCED_BY_HEADING, referencedByField } from '../../wording/plan-text.ts'
import type * as SheetReferences from '../sheet-references.ts'
import { useReferencedBy } from './use-referenced-by.ts'
import styles from './referenced-by.module.css'

/** What {@link ReferencedBy} shows. */
interface ReferencedByProps {
  /** The records that reference the record, with the fields they do so in (`useSheetReferences`). */
  readonly referrers: readonly SheetReferences.Referrer[]
}

/**
 * The **Referenced by** of a record's sheet: one line per type and field
 * that references the record, `MedicationRequest.subject` in mono, with how
 * many records do. Nothing while nothing references it (`referencedByOf`).
 */
const ReferencedBy = ({ referrers }: ReferencedByProps): JSX.Element | null =>
  useReferencedBy(referrers).pipe(
    Option.map((counts) => (
      <RecordSheetSection key="referenced-by" heading={REFERENCED_BY_HEADING}>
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
    )),
    Option.getOrNull
  )

export { ReferencedBy }
export type { ReferencedByProps }
