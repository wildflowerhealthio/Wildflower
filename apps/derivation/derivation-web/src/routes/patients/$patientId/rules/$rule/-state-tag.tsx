import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { JSX } from 'react'

import type { ValueState } from './-value-state.ts'
import styles from './-state-tag.module.css'

/**
 * A value's or a day's state, as a small tag in its result word. A new one
 * that `mayBeSaved`, read while a saved entry that could be it could not
 * be, says so beside the tag: it may be current or updated.
 */
const StateTag = ({
  state,
  mayBeSaved = false,
}: {
  readonly state: ValueState
  readonly mayBeSaved?: boolean
}): JSX.Element => (
  <span className={styles['state-tag__with-doubt']}>
    <span className={cn('text-label-3', styles['state-tag'], styles[`state-tag--${state}`])}>
      {state}
    </span>
    {state === 'new' && mayBeSaved && (
      <span className={cn('text-body-3', styles['state-tag__doubt'])}>, may already be saved</span>
    )}
  </span>
)

export { StateTag }
