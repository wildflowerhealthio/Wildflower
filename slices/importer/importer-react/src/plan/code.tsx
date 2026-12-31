import type { JSX, ReactNode } from 'react'

import styles from './code.module.css'

/** An inline file title or identifier, on the sunken surface. */
const Code = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <code className={styles['code']}>{children}</code>
)

export { Code }
