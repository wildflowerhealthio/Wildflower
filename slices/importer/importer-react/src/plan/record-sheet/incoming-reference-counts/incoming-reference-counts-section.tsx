import { Option } from 'effect'
import type { JSX } from 'react'

import { RecordSheetSection } from '../../record-sheet-section.tsx'
import { REFERENCED_BY_HEADING, referencedByField } from '../../wording/plan-text.ts'
import type { Referrer } from '../use-referrers.ts'
import { useIncomingReferenceCounts } from './use-incoming-reference-counts.ts'
import styles from './incoming-reference-counts-section.module.css'

/** What {@link IncomingReferenceCountsSection} shows. */
interface IncomingReferenceCountsSectionProps {
  /** The records that reference the record, with the fields they do so in (`useReferrers`). */
  readonly referrers: readonly Referrer[]
}

/**
 * The **Referenced by** of a record's sheet: one line per type and field
 * that references the record, `MedicationRequest.subject` in mono, with how
 * many records do. Nothing while nothing references it (`incomingReferenceCountsOf`).
 */
const IncomingReferenceCountsSection = ({
  referrers,
}: IncomingReferenceCountsSectionProps): JSX.Element | null => {
  const incomingReferenceCounts = useIncomingReferenceCounts(referrers)
  return incomingReferenceCounts.pipe(
    Option.map((counts) => (
      <RecordSheetSection key="incoming-reference-counts" heading={REFERENCED_BY_HEADING}>
        <ul className={styles['incoming-reference-counts-section']}>
          {counts.map(({ resourceType, field, records }) => {
            const typeAndField = referencedByField({ resourceType, field })
            return (
              <li key={typeAndField} className={styles['incoming-reference-counts-section__line']}>
                <span className={styles['incoming-reference-counts-section__field']}>
                  {typeAndField}
                </span>
                <span className={styles['incoming-reference-counts-section__count']}>
                  {records}
                </span>
              </li>
            )
          })}
        </ul>
      </RecordSheetSection>
    )),
    Option.getOrNull
  )
}

export { IncomingReferenceCountsSection }
export type { IncomingReferenceCountsSectionProps }
