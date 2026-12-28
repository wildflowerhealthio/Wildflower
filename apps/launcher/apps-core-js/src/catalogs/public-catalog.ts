/**
 * Wildflower's public App Catalog as a catalog the launcher reads, carrying
 * the catalog file this build was made with, so the launcher has apps to show
 * on a first run with no network.
 */

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Option, Schema } from 'effect'

import type { CatalogSource } from './catalog-reading.ts'

// The committed catalog itself, not a copy: the build inlines the file the
// catalog site publishes, so the two cannot drift.
import publishedCatalogJson from '../../../../app-catalog/app-catalog-web/public/apps.json' with { type: 'json' }

/**
 * Wildflower's App Catalog at `AppCatalog.CATALOG_BASE_URL`, with
 * `app-catalog-web`'s `public/apps.json` as of this build as its bundled
 * copy. A test there decodes that file, so decoding it here cannot fail.
 */
const PUBLIC_CATALOG_SOURCE: CatalogSource = {
  baseUrl: new URL(AppCatalog.CATALOG_BASE_URL),
  bundledCatalog: Option.some(Schema.decodeUnknownSync(AppCatalog.Catalog)(publishedCatalogJson)),
}

export { PUBLIC_CATALOG_SOURCE }
