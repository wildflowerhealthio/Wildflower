import type { JSX } from 'react'

import styles from './-catalog-read-error.module.css'

/** Props for {@link CatalogReadError}. */
interface CatalogReadErrorProps {
  /** Why the read failed: a failed fetch, a body that is not JSON, or one that is not a catalog. */
  readonly error: Error
  readonly retry: () => void
}

/**
 * That the catalog could not be read, in plain words, with the failure's
 * own message folded away beneath, over the Retry button.
 */
const CatalogReadError = ({ error, retry }: CatalogReadErrorProps): JSX.Element => (
  <section className={styles['catalog-read-error']}>
    <h2 className={styles['catalog-read-error__title']}>The catalog could not be read</h2>
    <p className={styles['catalog-read-error__message']}>
      The page could not fetch the catalog, or what came back is not a catalog. Retry tries again.
    </p>
    <details className={styles['catalog-read-error__details']}>
      <summary>Details</summary>
      <pre className={styles['catalog-read-error__detail']}>{error.message}</pre>
    </details>
    <button type="button" className="button-2 outline" onClick={retry}>
      Retry
    </button>
  </section>
)

export { CatalogReadError }
