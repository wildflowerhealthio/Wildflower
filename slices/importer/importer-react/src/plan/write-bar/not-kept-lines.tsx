import type { JSX } from 'react'

import { choicesNotKeptLine, editsNotKeptLine } from '../wording/plan-text.ts'
import styles from './not-kept-lines.module.css'

/** What {@link NotKeptLines} says. */
interface NotKeptLinesProps {
  /** How many of the reviewer's choices the last read again could not keep. */
  readonly choicesNotKept: number
  /** How many of the reviewer's edits the last read again did not keep. */
  readonly editsNotKept: number
}

/**
 * Above the write bar: how many of the reviewer's choices the last read
 * again could not keep, then how many of their edits it did not keep, each
 * a muted line and only when there were some.
 */
const NotKeptLines = ({ choicesNotKept, editsNotKept }: NotKeptLinesProps): JSX.Element => (
  <>
    {choicesNotKept > 0 ? (
      <p className={styles['not-kept-lines__line']}>{choicesNotKeptLine(choicesNotKept)}</p>
    ) : null}
    {editsNotKept > 0 ? (
      <p className={styles['not-kept-lines__line']}>{editsNotKeptLine(editsNotKept)}</p>
    ) : null}
  </>
)

export { NotKeptLines }
export type { NotKeptLinesProps }
