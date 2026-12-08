import { Option } from 'effect'
import type { JSX } from 'react'

import { DETAILS_LABEL, NO_REFERENCE_LINE } from './wording/plan-text.ts'
import styles from './record-sheet-details.module.css'

/** What {@link RecordSheetDetails} shows. */
interface RecordSheetDetailsProps {
  /**
   * The literal reference the record is written under or links to,
   * `<Type>/<id>`; `None` when it is not added or has no choice.
   */
  readonly literalReference: Option.Option<string>
}

/**
 * A record's Details, closed until asked for: the literal reference it is
 * written under or links to, in mono, or that it is not written.
 */
const RecordSheetDetails = ({ literalReference }: RecordSheetDetailsProps): JSX.Element => (
  <details className={styles['record-sheet-details']}>
    <summary className={styles['record-sheet-details__summary']}>{DETAILS_LABEL}</summary>
    <div className={styles['record-sheet-details__panel']}>
      {literalReference.pipe(
        Option.map((literal) => (
          <span key="reference" className={styles['record-sheet-details__reference']}>
            {literal}
          </span>
        )),
        Option.getOrElse(() => (
          <span className={styles['record-sheet-details__line']}>{NO_REFERENCE_LINE}</span>
        ))
      )}
    </div>
  </details>
)

export { RecordSheetDetails }
export type { RecordSheetDetailsProps }
