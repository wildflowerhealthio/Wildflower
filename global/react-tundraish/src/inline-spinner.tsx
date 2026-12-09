import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { ComponentProps, JSX } from 'react'

import styles from './inline-spinner.module.css'

/** Props for {@link InlineSpinner}: any `<span>` prop but its children and `aria-hidden`. */
type InlineSpinnerProps = Omit<ComponentProps<'span'>, 'children' | 'aria-hidden'>

/**
 * A small spinning ring beside the label of a control whose action is under
 * way, "Reading…" or "Importing…" on a busy button. Painted in
 * `currentColor`, so it takes the colour of the control it sits in, still
 * for a reader who asked for reduced motion, and `aria-hidden`: the control's
 * label and `aria-busy` say it is busy.
 */
const InlineSpinner = ({ className, ...rest }: InlineSpinnerProps): JSX.Element => (
  <span {...rest} aria-hidden="true" className={cn(styles['inline-spinner'], className)} />
)

export { InlineSpinner }
export type { InlineSpinnerProps }
