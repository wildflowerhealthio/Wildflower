/**
 * An app set up on the signed-in server: a client in its list
 * (`GET /authorization/clients`) registered for a HALO catalog entry and
 * naming a launch page, so the launcher can open it. The list is the one
 * place the launcher learns what apps there are, what each is called, its
 * logo and where it opens.
 */

import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import type { Client } from '@wildflowerhealthio/authorization-core/domain'
import { Array, Effect, Option } from 'effect'

/** An app set up on the server, as the launcher shows and opens it. */
interface SetUpApp {
  /** The HALO catalog entry its client was registered for: what the home screen names it by, and `$set-context`'s `appID`. */
  readonly softwareId: string
  /** Its client, random and opaque. */
  readonly clientId: string
  /** What the Owner is shown it as. */
  readonly name: string
  /** The page that opens it, sent `iss` and `launch`: its client's `initiateLoginUri`. */
  readonly launchPage: string
  /** Its client's `logoUri`, if it registered one. */
  readonly logo: Option.Option<string>
}

/** The host of `url`, if it reads as a URL. */
const hostOf = Option.liftThrowable((url: string): string => new URL(url).host)

/**
 * `client` as an app the launcher can open: one registered for a catalog
 * entry (`softwareId`) that names a launch page. A client turned off is
 * still set up. `None` for any other client, which no launcher can open.
 * A client registered with no name is called by its launch page's host.
 */
const setUpAppOf = (client: Client.Type): Option.Option<SetUpApp> =>
  Option.all({
    softwareId: Option.fromNullable(client.softwareId),
    launchPage: Option.fromNullable(client.initiateLoginUri),
  }).pipe(
    Option.map(({ softwareId, launchPage }) => ({
      softwareId,
      clientId: client.clientId,
      name:
        client.name === '' ? Option.getOrElse(hostOf(launchPage), () => launchPage) : client.name,
      launchPage,
      logo: Option.fromNullable(client.logoUri),
    }))
  )

/**
 * The apps set up on the signed-in server, in the order it lists their
 * clients; of several clients registered for one catalog entry, the first.
 */
const readSetUpApps: Effect.Effect<
  readonly SetUpApp[],
  Effect.Effect.Error<
    ReturnType<
      (typeof AuthorizationServerHttpApiClient.Service)['access-management']['ListClients']
    >
  >,
  AuthorizationServerHttpApiClient
> = Effect.flatMap(AuthorizationServerHttpApiClient, (server) =>
  server['access-management'].ListClients()
).pipe(
  Effect.map((clients) =>
    Array.dedupeWith(
      Array.filterMap(clients, setUpAppOf),
      (left, right) => left.softwareId === right.softwareId
    )
  )
)

export { readSetUpApps, setUpAppOf }
export type { SetUpApp }
