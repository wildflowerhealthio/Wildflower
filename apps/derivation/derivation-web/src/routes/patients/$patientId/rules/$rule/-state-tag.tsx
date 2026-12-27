import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { JSX } from 'react'

import type { ValueState } from './-value-state.ts'
import styles from './-state-tag.module.css'

/** A value's or a day's state, as a small tag in its result word. */
const StateTag = ({ state }: { readonly state: ValueState }): JSX.Element => (
  <span className={cn('text-label-3', styles['state-tag'], styles[`state-tag--${state}`])}>
    {state}
  </span>
)

export { StateTag }
