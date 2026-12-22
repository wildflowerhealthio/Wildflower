import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { DEMO_NOTICE } from '@wildflowerhealthio/smart-app-core'
import type { ComponentProps, JSX } from 'react'

import styles from './demo-line.module.css'

/**
 * Props for {@link DemoLine}: its own, and any other `<div>` prop, which go to
 * the root `<div>`.
 */
interface DemoLineProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** Called when the reader leaves the demo: back to the connect menu. */
  readonly onLeave: () => void
}

/** Says the app is open as a demo, above it for as long as it is, with the way back out. */
const DemoLine = ({ onLeave, className, ...rootProps }: DemoLineProps): JSX.Element => (
  <div {...rootProps} className={cn(styles['demo-line'], className)}>
    <span>{DEMO_NOTICE}</span>
    <LinkButton onClick={onLeave}>Leave the demo</LinkButton>
  </div>
)

export { DemoLine, type DemoLineProps }
