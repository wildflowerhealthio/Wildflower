import type { JSX } from 'react'

import styles from './problem-line.module.css'

/** Marks a problem line, for a form to find its first one. */
const PROBLEM_LINE_ATTRIBUTE = 'data-problem-line'

/**
 * A problem with a form field, as the line under it in the danger ramp. It can
 * be focused, for a form to move to it, but is no tab stop.
 */
const ProblemLine = ({ problem }: { readonly problem: string }): JSX.Element => (
  <span className={styles['problem-line']} tabIndex={-1} {...{ [PROBLEM_LINE_ATTRIBUTE]: true }}>
    {problem}
  </span>
)

export { PROBLEM_LINE_ATTRIBUTE, ProblemLine }
