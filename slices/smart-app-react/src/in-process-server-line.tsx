import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { ComponentProps, JSX } from 'react'

import type { InProcessServer } from './in-process-servers.ts'
import styles from './in-process-server-line.module.css'

/**
 * Props for {@link InProcessServerLine}: its own, and any other `<div>` prop,
 * which go to the root `<div>`.
 */
interface InProcessServerLineProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** The server the app is open on. */
  readonly server: InProcessServer
  /** Leave the server for the connect menu. */
  readonly leaveServer: () => void
}

/**
 * Says which server inside the page the app is open on and how long changes
 * last, above the app, with the way back out.
 */
const InProcessServerLine = ({
  server,
  leaveServer,
  className,
  ...rootProps
}: InProcessServerLineProps): JSX.Element => (
  <div {...rootProps} className={cn(styles['in-process-server-line'], className)}>
    <span>{server.copy.description} Changes are kept until this tab closes or refreshes.</span>
    <LinkButton onClick={leaveServer}>{server.copy.leaveLabel}</LinkButton>
  </div>
)

export { InProcessServerLine, type InProcessServerLineProps }
