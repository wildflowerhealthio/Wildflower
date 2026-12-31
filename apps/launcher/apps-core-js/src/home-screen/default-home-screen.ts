/**
 * The home screen the launcher writes on its first run against a server:
 * Wildflower's own apps in the catalog it ships with, then those in the
 * server's own catalog, each it can launch, in its catalog's order. Other
 * publishers' apps are added through Browse apps, which asks first.
 */

import type { HttpClient } from '@effect/platform'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Effect, Option, type ParseResult, Schema } from 'effect'

import { startsFromItsOwnApp } from '../catalog-app-registration/catalog-app-standing.ts'
import {
  RequestedRegistration,
  requestedRegistrationOf,
} from '../catalog-app-registration/requested-registration.ts'
import { CatalogReading, type CatalogSource } from '../catalogs/catalog-reading.ts'
import { readServerCatalog } from '../catalogs/server-catalog.ts'
import type { ClientRegistration } from '../http-api-definition/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import * as HomeScreen from './home-screen.ts'

/** An app the default home screen shows, and the registration that makes it ready to launch. */
interface DefaultApp {
  readonly app: AppCatalog.App
  readonly clientMetadata: ClientRegistration.ClientMetadata
}

/**
 * The apps of `apps` the default home screen shows: each Wildflower Health
 * publishes (`AppCatalog.WILDFLOWER_HEALTH_PUBLISHER_ID`) that starts from
 * the launcher (its scopes have `launch`) and whose entry carries
 * credentials the launcher can register, in `apps`' order.
 */
const defaultAppsOf = (apps: readonly AppCatalog.App[]): readonly DefaultApp[] =>
  Array.filterMap(apps, (app) =>
    app.publisher.id !== AppCatalog.WILDFLOWER_HEALTH_PUBLISHER_ID || startsFromItsOwnApp(app)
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

/** The entries showing `defaultApps`, the apps of the catalog at `catalogBaseUrl`, each with its name. */
const defaultEntriesOf = (
  catalogBaseUrl: URL,
  defaultApps: readonly DefaultApp[]
): readonly HomeScreen.Entry[] =>
  Array.map(defaultApps, ({ app }) =>
    HomeScreen.makeCatalogApp({ catalog: catalogBaseUrl.href, id: app.id }, Option.some(app.name))
  )

/** The home screen showing `defaultApps`, the apps of the catalog at `catalogBaseUrl`, each with its name. */
const makeDefaultHomeScreen = (
  catalogBaseUrl: URL,
  defaultApps: readonly DefaultApp[]
): HomeScreen.Type => HomeScreen.make(defaultEntriesOf(catalogBaseUrl, defaultApps))

/**
 * The entries of the signed-in server's own default apps: none when it
 * publishes no catalog, or its catalog can't be read, which costs only their
 * tiles, since Browse apps offers them later.
 */
const readServerDefaultEntries: Effect.Effect<
  readonly HomeScreen.Entry[],
  never,
  HttpClient.HttpClient | SignedInFhirBase
> = Effect.map(
  readServerCatalog,
  Option.match({
    onNone: () => [],
    onSome: CatalogReading.$match({
      Live: ({ baseUrl, apps }) => defaultEntriesOf(baseUrl, defaultAppsOf(apps)),
      Bundled: ({ baseUrl, apps }) => defaultEntriesOf(baseUrl, defaultAppsOf(apps)),
      Unreadable: () => [],
    }),
  })
)

/**
 * The default home screen: the default apps of the copy of `catalogSource`
 * this build carries, then the signed-in server's own. The public catalog is
 * not read live, so nothing published there since this build changes what
 * the home screen starts with; the server's own is the server's to say.
 */
const readDefaultHomeScreen = (
  catalogSource: CatalogSource
): Effect.Effect<
  HomeScreen.Type,
  ParseResult.ParseError,
  HttpClient.HttpClient | SignedInFhirBase
> =>
  Effect.zipWith(
    bundledDefaultAppsOf(catalogSource),
    readServerDefaultEntries,
    (defaultApps, serverEntries) =>
      HomeScreen.make(
        Array.appendAll(defaultEntriesOf(catalogSource.baseUrl, defaultApps), serverEntries)
      )
  )

export { defaultAppsOf, makeDefaultHomeScreen, readDefaultHomeScreen }
export type { DefaultApp }
