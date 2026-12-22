import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { DEMO_LINE_TEXT } from '@wildflowerhealthio/smart-app-core'
import { type ComponentProps, type JSX, useEffect, useRef } from 'react'

import styles from './demo-line.module.css'

/**
 * Props for {@link DemoLine}: its own, and any other `<div>` prop, which go to
 * the root `<div>`.
 */
interface DemoLineProps extends Omit<ComponentProps<'div'>, 'children' | 'ref'> {
  /** Leave the demo for the connect menu. */
  readonly leaveDemo: () => void
}

/**
 * Says the app is a demo, above it from the moment the demo is started for
 * as long as it runs, with the way back out. It takes the focus as it
 * appears: the button that started the demo is gone with the menu, and no
 * page load says that anything changed.
 */
const DemoLine = ({ leaveDemo, className, ...rootProps }: DemoLineProps): JSX.Element => {
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    rootRef.current?.focus()
  }, [])
  return (
    <div {...rootProps} ref={rootRef} tabIndex={-1} className={cn(styles['demo-line'], className)}>
      <span>{DEMO_LINE_TEXT}</span>
      <LinkButton onClick={leaveDemo}>Leave the demo</LinkButton>
    </div>
  )
}

export { DemoLine, type DemoLineProps }
