import { SiteFooter, SiteHeader, fromApp } from '@wildflowerhealthio/branding-react'
import type { JSX, ReactNode } from 'react'

import styles from './-catalog-page.module.css'

/**
 * Every page of the catalog: the shared site header and footer around the
 * catalog's title over `children`.
 */
function CatalogPage({ children }: { readonly children: ReactNode }): JSX.Element {
  return (
    <div className={styles['catalog-page']}>
      <SiteHeader nav={fromApp} />
      <main className={styles['catalog-page__main']}>
        <h1 className={styles['catalog-page__title']}>Wildflower App Catalog</h1>
        {children}
      </main>
      <SiteFooter />
    </div>
  )
}

export { CatalogPage }
