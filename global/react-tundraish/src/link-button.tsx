import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { ComponentProps, JSX, MouseEventHandler, ReactNode } from 'react'

import styles from './link-button.module.css'

interface LinkButtonProps extends Omit<ComponentProps<'button'>, 'type' | 'onClick' | 'children'> {
  readonly onClick: MouseEventHandler<HTMLButtonElement>
  readonly children: ReactNode
}

/**
 * A button that reads as **link text** — underlined accent text with no box —
 * for an action that lives inside prose or a compact surface (a tooltip, a
 * banner, a loader card) where a boxed button would overpower the copy. It is
 * a real `<button>`, not an `<a>`: the action mutates state rather than
 * navigating. Every other `<button>` prop (`disabled`, `aria-*`, `ref`, a
 * `className` added to its own) goes to the button.
 */
const LinkButton = ({ onClick, children, className, ...rest }: LinkButtonProps): JSX.Element => (
  <button
    {...rest}
    type="button"
    className={cn(styles['link-button'], className)}
    onClick={onClick}
  >
    {children}
  </button>
)

export { LinkButton }
export type { LinkButtonProps }
