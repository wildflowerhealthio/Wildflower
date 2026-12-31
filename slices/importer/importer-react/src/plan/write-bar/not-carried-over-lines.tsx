import type { JSX } from 'react'

import { choicesNotCarriedOverLine, editsNotCarriedOverLine } from '../wording/plan-text.ts'
import styles from './not-carried-over-lines.module.css'

/** What {@link NotCarriedOverLines} says. */
interface NotCarriedOverLinesProps {
  /** How many of the reviewer's choices the last read again could not carry over. */
  readonly choicesNotCarriedOver: number
  /** How many of the reviewer's edits the last read again did not carry over. */
  readonly editsNotCarriedOver: number
}

/**
 * Above the write bar: how many of the reviewer's choices the last read
 * again could not carry over, then how many of their edits it did not
 * carry over, each
 * a muted line and only when there were some.
 */
const NotCarriedOverLines = ({
  choicesNotCarriedOver,
  editsNotCarriedOver,
}: NotCarriedOverLinesProps): JSX.Element => (
  <>
    {choicesNotCarriedOver > 0 ? (
      <p className={styles['not-carried-over-lines__line']}>
        {choicesNotCarriedOverLine(choicesNotCarriedOver)}
      </p>
    ) : null}
    {editsNotCarriedOver > 0 ? (
      <p className={styles['not-carried-over-lines__line']}>
        {editsNotCarriedOverLine(editsNotCarriedOver)}
      </p>
    ) : null}
  </>
)

export { NotCarriedOverLines }
