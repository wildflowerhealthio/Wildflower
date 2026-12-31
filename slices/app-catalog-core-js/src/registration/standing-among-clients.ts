/**
 * Where a catalog app stands with a server, read from the server's list of
 * clients: the one read that answers for every app at once.
 */

import { Array, Option } from 'effect'

import type * as AppCatalog from '../app-catalog.ts'
import {
  CatalogAppStanding,
  standingOfStoredClient,
  startsFromItsOwnApp,
} from './catalog-app-standing.ts'
import { RequestedRegistration, requestedRegistrationOf } from './requested-registration.ts'

/** What `GET /authorization/clients` says of a client that decides an app's standing. */
interface ListedClient {
  readonly clientId: string
  /** The catalog entry it was registered for; `null` when it was registered any other way. */
  readonly softwareId: string | null
}

/** Where `app` stands with the server that lists `clients`. */
const catalogAppStandingAmong = (
  clients: readonly ListedClient[],
  app: AppCatalog.App
): CatalogAppStanding =>
  startsFromItsOwnApp(app)
    ? CatalogAppStanding.StartsFromItsOwnApp()
    : RequestedRegistration.$match(requestedRegistrationOf(app), {
        NoneInAdvance: () => CatalogAppStanding.ConfirmedAtFirstSignIn(),
        Incomplete: () => CatalogAppStanding.IncompleteEntry(),
        Requested: ({ clientMetadata }) =>
          standingOfStoredClient(
            clientMetadata,
            Array.findFirst(clients, ({ clientId }) => clientId === clientMetadata.client_id).pipe(
              Option.map(({ softwareId }) => ({ software_id: Option.fromNullable(softwareId) }))
            )
          ),
      })

export { catalogAppStandingAmong }
export type { ListedClient }
