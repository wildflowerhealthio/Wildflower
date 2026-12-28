import { type CatalogSource, WILDFLOWER_CATALOG_SOURCE } from '@wildflowerhealthio/apps-core-js'

/**
 * The catalogs the launcher offers apps from, and reads the home screen's
 * catalog apps from: Wildflower's App Catalog.
 */
const LAUNCHER_CATALOG_SOURCES: readonly CatalogSource[] = [WILDFLOWER_CATALOG_SOURCE]

export { LAUNCHER_CATALOG_SOURCES }
