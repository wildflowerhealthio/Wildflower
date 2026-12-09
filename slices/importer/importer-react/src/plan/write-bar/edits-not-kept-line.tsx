import type { JSX } from 'react'

import { editsNotKeptLine } from '../wording/plan-text.ts'
import styles from './edits-not-kept-line.module.css'

/** What {@link EditsNotKeptLine} says. */
interface EditsNotKeptLineProps {
  /** How many of the reviewer's edits the last read again did not keep. */
  readonly editsNotKept: number
}

/** Above the write bar: how many of the reviewer's edits the last read again did not keep; nothing when there were none. */
const EditsNotKeptLine = ({ editsNotKept }: EditsNotKeptLineProps): JSX.Element | null =>
  editsNotKept > 0 ? (
    <p className={styles['edits-not-kept-line']}>{editsNotKeptLine(editsNotKept)}</p>
  ) : null

export { EditsNotKeptLine }
export type { EditsNotKeptLineProps }
