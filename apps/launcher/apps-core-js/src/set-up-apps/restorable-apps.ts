/**
 * The apps that came with the server and were removed from it, which
 * Settings offers to restore: an entry of the server's own catalog
 * (`readServerCatalog`) that no set-up app is registered for, and whose
 * entry asks for a registration the server can take.
 */

import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  type ClientRegistration,
  RequestedRegistration,
  requestedRegistrationOf,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import { Array, Option } from 'effect'

import type { SetUpApp } from './set-up-app.ts'

/** An app that came with the server and isn't set up on it now, with the registration that restores it. */
interface RestorableApp {
  readonly app: AppCatalog.App
  readonly clientMetadata: ClientRegistration.ClientMetadata
}

/**
 * The entries of `serverCatalog` that none of `setUpApps` is registered
 * for, in the catalog's order, each with the registration its entry asks
 * for; an entry that asks for none the server can take is left out.
 */
const makeRestorableApps = (
  serverCatalog: AppCatalog.Catalog,
  setUpApps: readonly SetUpApp[]
): readonly RestorableApp[] =>
  Array.filterMap(serverCatalog, (app) =>
    Array.some(setUpApps, ({ softwareId }) => softwareId === app.id)
      ? Option.none()
      : RequestedRegistration.$match(requestedRegistrationOf(app), {
          Requested: ({ clientMetadata }) => Option.some({ app, clientMetadata }),
          Incomplete: () => Option.none(),
          NoneInAdvance: () => Option.none(),
        })
  )

export { makeRestorableApps }
export type { RestorableApp }
