import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { JSX } from 'react'

import styles from './expand-chevron.module.css'

/** The chevron at the end of a button that opens something under it: right when closed, down when open. */
const ExpandChevron = ({ expanded }: { readonly expanded: boolean }): JSX.Element => (
  <svg
    className={cn(styles['expand-chevron'], expanded ? styles['expand-chevron--expanded'] : null)}
    width={12}
    height={12}
    viewBox="0 0 12 12"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M4 2 L8 6 L4 10" />
  </svg>
)

export { ExpandChevron }
