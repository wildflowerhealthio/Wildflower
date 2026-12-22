import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { DEMO_LINE_TEXT } from '@wildflowerhealthio/smart-app-core'
import type { ComponentProps, JSX } from 'react'

import styles from './demo-line.module.css'

/**
 * Props for {@link DemoLine}: its own, and any other `<div>` prop, which go to
 * the root `<div>`.
 */
interface DemoLineProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** Leave the demo for the connect menu. */
  readonly leaveDemo: () => void
}

/**
 * Says the app is a demo, above it for as long as the demo runs, with the way
 * back out.
 */
const DemoLine = ({ leaveDemo, className, ...rootProps }: DemoLineProps): JSX.Element => (
  <div {...rootProps} className={cn(styles['demo-line'], className)}>
    <span>{DEMO_LINE_TEXT}</span>
    <LinkButton onClick={leaveDemo}>Leave the demo</LinkButton>
  </div>
)

export { DemoLine, type DemoLineProps }
