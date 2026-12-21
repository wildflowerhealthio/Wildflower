import { widestLabel } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { HIDE_LABEL, SHOW_LABEL } from '../wording/plan-text.ts'
import styles from './fold-line.module.css'

/** What {@link FoldLine} shows and does. */
interface FoldLineProps {
  /** What is folded under it: "12 same as existing", "6 routine notes". */
  readonly line: string
  /** Whether what it folds is shown. */
  readonly isUnfolded: boolean
  /** Shows what it folds, or folds it away again. */
  readonly onToggle: () => void
}

/**
 * A **fold line**: a full-width button on the sunken surface saying what is
 * folded under it, then Show, or Hide once it is unfolded, held as wide as
 * the wider of the two.
 *
 * @remarks
 * Whether it is unfolded is its caller's state, and what it folds its
 * caller's to show: a group's rows the same as existing ones are items of the
 * same list as the rows above them, so a row a choice moves keeps its element.
 */
const FoldLine = ({ line, isUnfolded, onToggle }: FoldLineProps): JSX.Element => (
  <button
    type="button"
    className={styles['fold-line']}
    aria-expanded={isUnfolded}
    onClick={onToggle}
  >
    <span className={styles['fold-line__line']}>{line}</span>
    <span
      className={styles['fold-line__action']}
      {...widestLabel({ labels: [SHOW_LABEL, HIDE_LABEL] })}
    >
      {isUnfolded ? HIDE_LABEL : SHOW_LABEL}
    </span>
  </button>
)

export { FoldLine }
