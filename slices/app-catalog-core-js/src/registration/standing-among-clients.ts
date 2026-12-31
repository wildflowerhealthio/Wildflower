/**
 * Where a catalog app stands with a server, read from the server's list of
 * clients: the one read that answers for every app at once.
 */

import { Array, Either, Option } from 'effect'

import type * as AppCatalog from '../app-catalog.ts'
import {
  type CatalogAppStanding,
  standingBeforeAskingOf,
  standingOfStoredClient,
} from './catalog-app-standing.ts'

/**
 * What `GET /authorization/clients` says of a client that decides an app's
 * standing. Whether the client is turned off is left out on purpose: an app
 * that is turned off is still set up, and the switch is to go.
 */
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
  Either.match(standingBeforeAskingOf(app), {
    onLeft: (standing) => standing,
    onRight: (clientMetadata) =>
      standingOfStoredClient(
        clientMetadata,
        Array.findFirst(clients, ({ clientId }) => clientId === clientMetadata.client_id).pipe(
          Option.map(({ softwareId }) => ({ software_id: Option.fromNullable(softwareId) }))
        )
      ),
  })

export { catalogAppStandingAmong }
export type { ListedClient }
