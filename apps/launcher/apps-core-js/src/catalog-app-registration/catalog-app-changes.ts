/**
 * Reading, adding and removing a catalog app at the signed-in server's
 * client registration endpoint, each answering where the app then stands.
 * A refusal fails with the server's body, decoded; nothing is retried.
 */

import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Effect, Option, Schema } from 'effect'

import { ClientRegistrationHttpApiClient } from '../clients/index.ts'
import { ClientRegistration } from '../http-api-definition/index.ts'
import {
  CatalogAppStanding,
  standingOfStoredClient,
  startsFromItsOwnApp,
} from './catalog-app-standing.ts'
import { clientMetadataIfPreassigned } from './requested-registration.ts'

type RegistrationEndpoints = (typeof ClientRegistrationHttpApiClient.Service)['client-registration']

/** What calling `Endpoint` fails with: a refusal it declares, decoded, or the request failing. */
type FailureOf<Endpoint extends keyof RegistrationEndpoints> = Effect.Effect.Error<
  ReturnType<RegistrationEndpoints[Endpoint]>
>

const isClientNotFound = Schema.is(ClientRegistration.ClientNotFoundSchema)

/**
 * The client the server holds under `clientId`, if any: the one read that
 * decides whether a catalog app is added. Per client, because the server's
 * client list (`GET /authorization/clients`) carries no `software_id`; once
 * it does, one list read can stand in for this, and nothing else here
 * changes.
 */
const readStoredClient = (
  clientId: string
): Effect.Effect<
  Option.Option<ClientRegistration.ClientInformation>,
  Exclude<FailureOf<'GetClient'>, ClientRegistration.ClientNotFound>,
  ClientRegistrationHttpApiClient
> =>
  Effect.flatMap(ClientRegistrationHttpApiClient, (client) =>
    client['client-registration'].GetClient({ path: { clientId } })
  ).pipe(
    Effect.map(Option.some),
    Effect.catchIf(isClientNotFound, () => Effect.succeed(Option.none()))
  )

/**
 * Where `app` stands with the server. An app that starts from its own app,
 * or whose entry carries no credentials, is decided without asking the
 * server; any other by the client stored under its client id
 * ({@link readStoredClient}).
 */
const readCatalogAppStanding = (
  app: AppCatalog.App
): Effect.Effect<
  CatalogAppStanding,
  Exclude<FailureOf<'GetClient'>, ClientRegistration.ClientNotFound>,
  ClientRegistrationHttpApiClient
> => {
  if (startsFromItsOwnApp(app)) return Effect.succeed(CatalogAppStanding.StartsFromItsOwnApp())
  return Option.match(clientMetadataIfPreassigned(app), {
    onNone: () => Effect.succeed(CatalogAppStanding.NotAdded()),
    onSome: ({ client_id: clientId }) =>
      readStoredClient(clientId).pipe(
        Effect.map((storedClient) => standingOfStoredClient(app, storedClient))
      ),
  })
}

/**
 * Adds `app`: registers the client its entry asks for (`201` new, `200`
 * already there, its blanks filled), or, for an entry carrying no
 * credentials, nothing, so its first sign-in asks the Owner.
 */
const addCatalogApp = (
  app: AppCatalog.App
): Effect.Effect<
  CatalogAppStanding,
  FailureOf<'RegisterClient'>,
  ClientRegistrationHttpApiClient
> =>
  Option.match(clientMetadataIfPreassigned(app), {
    onNone: () => Effect.succeed(CatalogAppStanding.AddedWithoutRegistration()),
    onSome: (clientMetadata) =>
      Effect.flatMap(ClientRegistrationHttpApiClient, (client) =>
        client['client-registration'].RegisterClient({ payload: clientMetadata })
      ).pipe(Effect.map((storedClient) => standingOfStoredClient(app, Option.some(storedClient)))),
  })

/**
 * Removes `app`: deletes the client under its client id, which signs it out
 * everywhere. A client already gone counts as removed. An entry carrying no
 * credentials was never registered, so there is nothing to delete.
 */
const removeCatalogApp = (
  app: AppCatalog.App
): Effect.Effect<
  CatalogAppStanding,
  Exclude<FailureOf<'DeleteClient'>, ClientRegistration.ClientNotFound>,
  ClientRegistrationHttpApiClient
> =>
  Option.match(clientMetadataIfPreassigned(app), {
    onNone: () => Effect.succeed(CatalogAppStanding.NotAdded()),
    onSome: ({ client_id: clientId }) =>
      Effect.flatMap(ClientRegistrationHttpApiClient, (client) =>
        client['client-registration'].DeleteClient({ path: { clientId } })
      ).pipe(
        Effect.catchIf(isClientNotFound, () => Effect.void),
        Effect.as(CatalogAppStanding.NotAdded())
      ),
  })

export { addCatalogApp, readCatalogAppStanding, removeCatalogApp }
