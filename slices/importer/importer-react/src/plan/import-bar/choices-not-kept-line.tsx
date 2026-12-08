import type { JSX } from 'react'

import { choicesNotKeptLine } from '../wording/plan-text.ts'
import styles from './choices-not-kept-line.module.css'

/** What {@link ChoicesNotKeptLine} says. */
interface ChoicesNotKeptLineProps {
  /** How many of the reviewer's choices the last read again could not keep. */
  readonly choicesNotKept: number
}

/** Above the import bar: how many of the reviewer's choices the last read again could not keep; nothing when it kept every one. */
const ChoicesNotKeptLine = ({ choicesNotKept }: ChoicesNotKeptLineProps): JSX.Element | null =>
  choicesNotKept > 0 ? (
    <p className={styles['choices-not-kept-line']}>{choicesNotKeptLine(choicesNotKept)}</p>
  ) : null

export { ChoicesNotKeptLine }
export type { ChoicesNotKeptLineProps }
