import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { DEMO_LINE_TEXT } from '@wildflowerhealthio/smart-app-core'
import type { ComponentProps, JSX } from 'react'

import styles from './in-process-server-line.module.css'

/**
 * Props for {@link InProcessServerLine}: its own, and any other `<div>` prop,
 * which go to the root `<div>`.
 */
interface InProcessServerLineProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** Leave the server for the connect menu. */
  readonly leaveServer: () => void
}

/**
 * Says the app is a demo, above it for as long as the demo runs, with the way
 * back out.
 */
const InProcessServerLine = ({
  leaveServer,
  className,
  ...rootProps
}: InProcessServerLineProps): JSX.Element => (
  <div {...rootProps} className={cn(styles['in-process-server-line'], className)}>
    <span>{DEMO_LINE_TEXT}</span>
    <LinkButton onClick={leaveServer}>Leave the demo</LinkButton>
  </div>
)

export { InProcessServerLine, type InProcessServerLineProps }
