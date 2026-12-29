import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { ComponentProps, JSX } from 'react'

import styles from './page-action.module.css'

/** Props for {@link PageAction}. */
interface PageActionProps extends Omit<ComponentProps<'button'>, 'type'> {
  /** Whether this is what the page expects to be pressed next; at most one on the page is. */
  readonly isMain: boolean
}

/**
 * A button that ends the visit or moves it on: across the page and tall
 * enough for a thumb, filled when it is the page's main one.
 */
const PageAction = ({ isMain, className, ...buttonProps }: PageActionProps): JSX.Element => (
  <button
    {...buttonProps}
    type="button"
    className={cn('button-4', isMain ? 'filled' : 'outline', styles['page-action'], className)}
  />
)

export { PageAction, type PageActionProps }
