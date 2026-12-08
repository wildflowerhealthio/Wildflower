import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { type Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { RecordSheetSection } from '../../record-sheet-section.tsx'
import { referenceFieldLabel, REFERENCES_HEADING } from '../../wording/plan-text.ts'
import type * as SheetReferences from '../sheet-references.ts'
import styles from './references-made.module.css'

/** What {@link ReferencesMade} shows and does. */
interface ReferencesMadeProps {
  /** The references the record makes. */
  readonly references: Arr.NonEmptyReadonlyArray<SheetReferences.ReferenceMade>
  /** Called with the key of the record of the import a reference names: shows that record in the sheet. */
  readonly showRecord: (key: RecordKey.Type) => void
}

/** A reference's field and the type it names, over what it shows, then what the import does with it. */
const ReferenceText = ({
  reference: { field, referencedType, display, state },
}: {
  readonly reference: SheetReferences.ReferenceMade
}): JSX.Element => (
  <>
    <span className={styles['references-made__text']}>
      <span className={styles['references-made__field']}>
        {referenceFieldLabel({ field, referencedType })}
      </span>
      <span className={styles['references-made__display']}>{display}</span>
    </span>
    {state.pipe(
      Option.map((shownState) => (
        <span key="state" className={styles['references-made__state']}>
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
 * which says so when it keeps its display alone.
 */
const ReferencesMade = ({ references, showRecord }: ReferencesMadeProps): JSX.Element => (
  <RecordSheetSection heading={REFERENCES_HEADING}>
    <ul className={styles['references-made']}>
      {references.map((reference) => (
        <li key={reference.path} className={styles['references-made__reference']}>
          {reference.record.pipe(
            Option.map(({ key }) => (
              <button
                key="record"
                type="button"
                className={styles['references-made__row']}
                onClick={() => {
                  showRecord(key)
                }}
              >
                <ReferenceText reference={reference} />
                <svg
                  aria-hidden="true"
                  className={styles['references-made__chevron']}
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                >
                  <path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z" />
                </svg>
              </button>
            )),
            Option.getOrElse(() => (
              <div className={styles['references-made__row']}>
                <ReferenceText reference={reference} />
              </div>
            ))
          )}
        </li>
      ))}
    </ul>
  </RecordSheetSection>
)

export { ReferencesMade }
export type { ReferencesMadeProps }
