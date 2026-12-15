import { Option } from 'effect'
import type { JSX } from 'react'

import { DETAILS_LABEL, NO_REFERENCE_LINE } from '../../wording/plan-text.ts'
import styles from './written-reference-details.module.css'

/** What {@link WrittenReferenceDetails} shows. */
interface WrittenReferenceDetailsProps {
  /**
   * The literal reference the record is written under or links to,
   * `<Type>/<id>`; `None` when it is not added, has no choice or is
   * unneeded.
   */
  readonly literalReference: Option.Option<string>
}

/**
 * A record's Details, closed until asked for: the literal reference it is
 * written under or links to, in mono, or that it is not written.
 */
const WrittenReferenceDetails = ({
  literalReference,
}: WrittenReferenceDetailsProps): JSX.Element => (
  <details className={styles['written-reference-details']}>
    <summary className={styles['written-reference-details__summary']}>{DETAILS_LABEL}</summary>
    <div className={styles['written-reference-details__panel']}>
      {literalReference.pipe(
        Option.map((literal) => (
          <span key="reference" className={styles['written-reference-details__reference']}>
            {literal}
          </span>
        )),
        Option.getOrElse(() => (
          <span className={styles['written-reference-details__line']}>{NO_REFERENCE_LINE}</span>
        ))
      )}
    </div>
  </details>
)

export { WrittenReferenceDetails }
export type { WrittenReferenceDetailsProps }
