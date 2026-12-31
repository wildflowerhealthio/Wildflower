import type { JSX, ReactNode } from 'react'

import styles from './-page-title.module.css'

/** A page's one `h1`. */
const PageTitle = ({ children }: { readonly children: ReactNode }): JSX.Element => (
  <h1 className={styles['page-title']}>{children}</h1>
)

export { PageTitle }
