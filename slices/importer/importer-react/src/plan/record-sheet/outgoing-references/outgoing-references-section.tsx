import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import type { JSX } from 'react'

import { referenceFieldLabel, REFERENCES_HEADING } from '../../wording/plan-text.ts'
import type { ReferencedRecords } from '../../wording/row-text.ts'
import { RecordSheetSection } from '../record-sheet-section.tsx'
import { type OutgoingReference, useOutgoingReferences } from './use-outgoing-references.ts'
import styles from './outgoing-references-section.module.css'

/** What {@link OutgoingReferencesSection} shows and does. */
interface OutgoingReferencesSectionProps {
  /** Every record of the review's resolution, titled once (`useReferencedRecords`). */
  readonly referencedRecords: ReferencedRecords
  /** The record the sheet is open for, as the review resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Called with the key of the record of the import a reference names: makes that record the sheet's active record. */
  readonly switchActiveRecord: (key: RecordKey.Type) => void
}

/** A reference's field and the type it names, over what it shows, then what the import does with it. */
const ReferenceText = ({
  reference: { field, referencedType, display, state },
}: {
  readonly reference: OutgoingReference
}): JSX.Element => (
  <>
    <span className={styles['outgoing-references-section__text']}>
      <span className={styles['outgoing-references-section__field']}>
        {referenceFieldLabel({ field, referencedType })}
      </span>
      <span className={styles['outgoing-references-section__display']}>{display}</span>
    </span>
    {state.pipe(
      Option.map((shownState) => (
        <span key="state" className={styles['outgoing-references-section__state']}>
          {shownState}
        </span>
      )),
      Option.getOrNull
    )}
  </>
)

/**
 * The **References** of a record's sheet: one row per reference the record
 * makes, its field and the type it names over what it shows. A reference
 * to a record of the import is a button that shows that record in the
 * sheet, saying what the import does with it; any other is a plain row,
 * which says so when it keeps its display alone. Nothing while the record
 * makes no reference with something to show (`outgoingReferencesOf`).
 */
const OutgoingReferencesSection = ({
  referencedRecords,
  resolved,
  switchActiveRecord,
}: OutgoingReferencesSectionProps): JSX.Element | null => {
  const outgoingReferences = useOutgoingReferences(referencedRecords, resolved)
  return outgoingReferences.pipe(
    Option.map((references) => (
      <RecordSheetSection key="outgoing-references" heading={REFERENCES_HEADING}>
        <ul className={styles['outgoing-references-section']}>
          {references.map((reference) => (
            <li key={reference.path} className={styles['outgoing-references-section__reference']}>
              {reference.record.pipe(
                Option.map(({ key }) => (
                  <button
                    key="record"
                    type="button"
                    className={styles['outgoing-references-section__row']}
                    onClick={() => {
                      switchActiveRecord(key)
                    }}
                  >
                    <ReferenceText reference={reference} />
                    <svg
                      aria-hidden="true"
                      className={styles['outgoing-references-section__chevron']}
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                    >
                      <path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z" />
                    </svg>
                  </button>
                )),
                Option.getOrElse(() => (
                  <div className={styles['outgoing-references-section__row']}>
                    <ReferenceText reference={reference} />
                  </div>
                ))
              )}
            </li>
          ))}
        </ul>
      </RecordSheetSection>
    )),
    Option.getOrNull
  )
}

export { OutgoingReferencesSection }
export type { OutgoingReferencesSectionProps }
