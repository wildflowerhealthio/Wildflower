/**
 * Finding a home screen's catalog app in the catalogs the launcher reads,
 * which hold everything about it the home screen does not keep.
 */

import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Option } from 'effect'

import { CatalogReading } from '../catalogs/catalog-reading.ts'
import type * as HomeScreen from './home-screen.ts'

/**
 * The app `catalogApp` names, as its catalog lists it now, or as the copy
 * this build carries lists it when the catalog can't be read. `None` when
 * the catalog no longer lists it, the launcher reads no such catalog, or it
 * can read neither the catalog nor a copy of it.
 */
const findListedApp = (
  catalogReadings: readonly CatalogReading[],
  catalogApp: Pick<HomeScreen.CatalogApp, 'catalog' | 'id'>
): Option.Option<AppCatalog.App> =>
  Array.findFirst(catalogReadings, ({ baseUrl }) => baseUrl.href === catalogApp.catalog).pipe(
    Option.flatMap(
      CatalogReading.$match({
        Live: ({ apps }) => Option.some(apps),
        Bundled: ({ apps }) => Option.some(apps),
        Unreadable: () => Option.none(),
      })
    ),
    Option.flatMap(Array.findFirst((app) => app.id === catalogApp.id))
  )

export { findListedApp }
