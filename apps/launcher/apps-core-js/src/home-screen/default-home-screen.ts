/**
 * The home screen the launcher writes on its first run against a server:
 * every app of the catalog it ships with that it can launch, in the
 * catalog's order.
 */

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Effect, Option, type ParseResult, Schema } from 'effect'

import { startsFromItsOwnApp } from '../catalog-app-registration/catalog-app-standing.ts'
import {
  RequestedRegistration,
  requestedRegistrationOf,
} from '../catalog-app-registration/requested-registration.ts'
import type { CatalogSource } from '../catalogs/catalog-reading.ts'
import type { ClientRegistration } from '../http-api-definition/index.ts'
import * as HomeScreen from './home-screen.ts'

/** An app the default home screen shows, and the registration that makes it ready to launch. */
interface DefaultApp {
  readonly app: AppCatalog.App
  readonly clientMetadata: ClientRegistration.ClientMetadata
}

/**
 * The apps of `apps` the default home screen shows: each that starts from
 * the launcher (its scopes have `launch`) and whose entry carries
 * credentials the launcher can register, in `apps`' order.
 */
const defaultAppsOf = (apps: readonly AppCatalog.App[]): readonly DefaultApp[] =>
  Array.filterMap(apps, (app) =>
    startsFromItsOwnApp(app)
      ? Option.none()
      : RequestedRegistration.$match(requestedRegistrationOf(app), {
          NoneInAdvance: () => Option.none(),
          Incomplete: () => Option.none(),
          Requested: ({ clientMetadata }) => Option.some({ app, clientMetadata }),
        })
  )

/**
 * The default apps of the copy of `catalogSource` this build carries: none
 * when it carries none. Fails when the copy does not decode, which the
 * catalog's own tests rule out.
 */
const bundledDefaultAppsOf = ({
  bundledCatalogJson,
}: CatalogSource): Effect.Effect<readonly DefaultApp[], ParseResult.ParseError> =>
  Option.match(bundledCatalogJson, {
    onNone: () => Effect.succeed([]),
    onSome: (catalogJson) =>
      Effect.map(Schema.decodeUnknown(AppCatalog.Catalog)(catalogJson), defaultAppsOf),
  })

/** The home screen showing `defaultApps`, the apps of the catalog at `catalogBaseUrl`. */
const defaultHomeScreenOf = (
  catalogBaseUrl: URL,
  defaultApps: readonly DefaultApp[]
): HomeScreen.Type =>
  HomeScreen.make(
    Array.map(defaultApps, ({ app }): HomeScreen.Entry => ({
      type: 'catalog-app',
      catalog: catalogBaseUrl.href,
      id: app.id,
    }))
  )

export { bundledDefaultAppsOf, defaultAppsOf, defaultHomeScreenOf }
export type { DefaultApp }
