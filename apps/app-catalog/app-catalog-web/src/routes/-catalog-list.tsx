import { useRouter } from '@tanstack/react-router'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Option, pipe } from 'effect'
import type { JSX } from 'react'

import styles from './-catalog-list.module.css'

/** One app of the list: its icon, name, one-line description, tags and publisher. */
function CatalogListApp({ app }: { readonly app: AppCatalog.App }): JSX.Element {
  const { basepath } = useRouter()
  return (
    <li className={styles['catalog-list__app']}>
      <img className={styles['catalog-list__icon']} src={app.iconUrl} alt="" />
      <h2 className={styles['catalog-list__name']}>
        <a href={`${basepath}app/${app.id}`}>{app.name}</a>
      </h2>
      <p className={styles['catalog-list__description']}>{app.descriptionShort}</p>
      {pipe(
        app.tags ?? [],
        Option.liftPredicate(Array.isNonEmptyReadonlyArray),
        Option.map((tags) => (
          <ul key="tags" className={styles['catalog-list__tags']} aria-label="Tags">
            {tags.map((tag) => (
              <li key={tag} className={styles['catalog-list__tag']}>
                {AppCatalog.TAG_LABELS[tag]}
              </li>
            ))}
          </ul>
        )),
        Option.getOrNull
      )}
      <p className={styles['catalog-list__publisher']}>Published by {app.publisher.name}</p>
    </li>
  )
}

/** Props for {@link CatalogList}. */
interface CatalogListProps {
  /** The apps the search and filters found, in the catalog's order. */
  readonly apps: AppCatalog.Catalog
  readonly clearSearchAndFilters: () => void
}

/** The apps found, or, when there are none, a way back to the whole catalog. */
function CatalogList({ apps, clearSearchAndFilters }: CatalogListProps): JSX.Element {
  if (Array.isEmptyReadonlyArray(apps)) {
    return (
      <>
        <p className={styles['catalog-list__empty']}>No apps match.</p>
        <button type="button" className="button-2 outline" onClick={clearSearchAndFilters}>
          Clear search and filters
        </button>
      </>
    )
  }
  return (
    <ul className={styles['catalog-list']}>
      {apps.map((app) => (
        <CatalogListApp key={app.id} app={app} />
      ))}
    </ul>
  )
}

export { CatalogList }
