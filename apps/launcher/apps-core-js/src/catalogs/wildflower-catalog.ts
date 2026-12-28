/**
 * Wildflower's App Catalog as a catalog the launcher reads, carrying the
 * catalog file this build was made with, so the launcher has apps to show on
 * a first run with no network.
 */

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Option } from 'effect'

import type { CatalogSource } from './catalog-reading.ts'

// The build inlines app-catalog-web's `public/apps.json` as committed, so the
// launcher's copy is whatever was committed when the launcher was built.
import publishedCatalogJson from '../../../../app-catalog/app-catalog-web/public/apps.json' with { type: 'json' }

/**
 * Wildflower's App Catalog at `AppCatalog.CATALOG_BASE_URL`, with
 * `app-catalog-web`'s `public/apps.json` as of this build as its bundled
 * copy. `app-catalog-web/src/catalog.test.ts` decodes that file; the
 * launcher decodes its copy only when the catalog cannot be read.
 */
const WILDFLOWER_CATALOG_SOURCE: CatalogSource = {
  baseUrl: new URL(AppCatalog.CATALOG_BASE_URL),
  bundledCatalogJson: Option.some(publishedCatalogJson),
}

export { WILDFLOWER_CATALOG_SOURCE }
