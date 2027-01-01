/**
 * An app set up on the signed-in server: a client in its list
 * (`GET /authorization/clients`) registered for a HALO catalog entry and
 * naming a launch page, so the launcher can open it. The list is the one
 * place the launcher learns what apps there are, what each is called, its
 * logo and where it opens.
 */

import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import type { Client } from '@wildflowerhealthio/authorization-core/domain'
import { Array, Effect, Option, Schema } from 'effect'

/**
 * The HALO catalog entry a client was registered for, as the launcher names
 * an app by it: on the home screen, and as `$set-context`'s `appID`.
 */
const SoftwareId = Schema.NonEmptyTrimmedString

/** Whether `hostname`, as a `URL` writes it, is a loopback host: `localhost`, `127.0.0.0/8` or `[::1]`. */
const isLoopbackHostname = (hostname: string): boolean =>
  hostname.toLowerCase() === 'localhost' ||
  hostname === '[::1]' ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)

/**
 * A page the launcher sends the browser to with a launch: an absolute
 * `https` URL, or `http` to a loopback host, with no fragment, the server's
 * own rule for an `initiate_login_uri`; and with no `iss` or `launch` query
 * parameter, since the launcher adds them.
 */
const LaunchPage = Schema.String.pipe(
  Schema.filter((text) => {
    if (!URL.canParse(text)) return `${JSON.stringify(text)} is not a URL`
    const url = new URL(text)
    const httpsOrLoopback =
      url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHostname(url.hostname))
    if (!httpsOrLoopback) {
      return `${JSON.stringify(text)} is neither https nor http to a loopback host`
    }
    if (url.hash !== '') return `${JSON.stringify(text)} has a fragment`
    if (url.searchParams.has('iss') || url.searchParams.has('launch')) {
      return `${JSON.stringify(text)} carries iss or launch, which the launcher adds`
    }
    return true
  }),
  Schema.annotations({ identifier: 'LaunchPage' })
)

/** An app set up on the server, as the launcher shows and opens it. */
interface SetUpApp {
  /** The HALO catalog entry its client was registered for ({@link SoftwareId}). */
  readonly softwareId: string
  /** Its client, random and opaque. */
  readonly clientId: string
  /** What the Owner is shown it as. */
  readonly name: string
  /** The page that opens it, sent `iss` and `launch`: its client's `initiateLoginUri` ({@link LaunchPage}). */
  readonly launchPage: string
  /** Its client's `logoUri`, if it registered one. */
  readonly logo: Option.Option<string>
}

/** The host of `launchPage`, which says where an app comes from. */
const launchPageHostOf = ({ launchPage }: Pick<SetUpApp, 'launchPage'>): string =>
  new URL(launchPage).host

const decodeSoftwareId = Schema.decodeUnknownOption(SoftwareId)
const decodeLaunchPage = Schema.decodeUnknownOption(LaunchPage)

/**
 * `client` as an app the launcher can open: one registered for a catalog
 * entry (a {@link SoftwareId}) that names a {@link LaunchPage}. A client
 * turned off is still set up. `None` for any other client, which no
 * launcher can open. A client registered with no name is called by its
 * launch page's host.
 */
const setUpAppOf = (client: Client.Type): Option.Option<SetUpApp> =>
  Option.all({
    softwareId: decodeSoftwareId(client.softwareId),
    launchPage: decodeLaunchPage(client.initiateLoginUri),
  }).pipe(
    Option.map(({ softwareId, launchPage }) => ({
      softwareId,
      clientId: client.clientId,
      name: client.name === '' ? launchPageHostOf({ launchPage }) : client.name,
      launchPage,
      logo: Option.fromNullable(client.logoUri),
    }))
  )

/**
 * The apps set up on the signed-in server, in the order it lists their
 * clients. Of several clients registered for one catalog entry, the first
 * is shown; `$set-context` refuses to launch any of them (`409`), and the
 * launch says so in the server's words.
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

export { LaunchPage, launchPageHostOf, readSetUpApps, setUpAppOf, SoftwareId }
export type { SetUpApp }
