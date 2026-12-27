import type { JSX } from 'react'

import styles from './app-title.module.css'

/** The app's title, over every page. */
const AppTitle = (): JSX.Element => (
  <header className={styles['app-title']}>
    <h1 className="text-heading-3">Derivation</h1>
  </header>
)

export { AppTitle }
