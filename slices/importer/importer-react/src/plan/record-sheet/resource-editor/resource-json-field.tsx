import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { ComponentProps, JSX } from 'react'

import styles from './resource-json-field.module.css'

/**
 * The text field a record's JSON is shown or edited in: a plain
 * `<textarea>` in mono, never spell-checked. It takes every other prop of a
 * `<textarea>`, `readOnly` for a record that is only shown.
 */
const ResourceJsonField = ({
  className,
  ...textareaProps
}: Omit<ComponentProps<'textarea'>, 'spellCheck'>): JSX.Element => (
  <textarea
    {...textareaProps}
    spellCheck={false}
    className={cn(styles['resource-json-field'], className)}
  />
)

export { ResourceJsonField }
