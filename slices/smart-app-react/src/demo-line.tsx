import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { DEMO_NOTICE } from '@wildflowerhealthio/smart-app-core'
import { type ComponentProps, type JSX, useEffect, useRef } from 'react'

import styles from './demo-line.module.css'

/**
 * Props for {@link DemoLine}: its own, and any other `<div>` prop, which go to
 * the root `<div>`.
 */
interface DemoLineProps extends Omit<ComponentProps<'div'>, 'children' | 'ref'> {
  /** Called when the reader leaves the demo: back to the connect menu. */
  readonly onLeave: () => void
}

/**
 * Says the app is open as a demo, above it for as long as it is, with the way
 * back out. It takes the focus as it appears: the button that opened the demo
 * is gone with the menu, and no page load says that anything changed.
 */
const DemoLine = ({ onLeave, className, ...rootProps }: DemoLineProps): JSX.Element => {
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    rootRef.current?.focus()
  }, [])
  return (
    <div {...rootProps} ref={rootRef} tabIndex={-1} className={cn(styles['demo-line'], className)}>
      <span>{DEMO_NOTICE}</span>
      <LinkButton onClick={onLeave}>Leave the demo</LinkButton>
    </div>
  )
}

export { DemoLine, type DemoLineProps }
