/**
 * Whether the signed-in server has what this launcher needs: the client
 * registration endpoint, through which apps are set up on the server (by
 * the App Catalog), so a server without one can hold no app for the
 * launcher to show; and HALO's `$set-context`, which launches one. Decided
 * once, from what the server advertises, never from a call that failed.
 */

import { Array, Effect, Option } from 'effect'

import { ServerSupportHttpApiClient } from './clients/index.ts'

/** HALO's canonical URL for `$set-context`, which a CapabilityStatement cites as the operation's definition. */
const SET_CONTEXT_DEFINITION =
  'http://fhir.infoway-inforoute.ca/io/HALO/OperationDefinition/set-context'

/** What the signed-in server advertises of what the launcher needs. */
interface ServerSupport {
  /** Its SMART configuration names a `registration_endpoint`. */
  readonly advertisesRegistration: boolean
  /** Its CapabilityStatement lists the `set-context` operation. */
  readonly advertisesSetContext: boolean
}

type ServerSupportEndpoints = (typeof ServerSupportHttpApiClient.Service)['server-support']

/**
 * Reads what the signed-in server advertises: its SMART configuration and
 * its CapabilityStatement, together. Fails when either can't be read.
 */
const readServerSupport: Effect.Effect<
  ServerSupport,
  Effect.Effect.Error<ReturnType<ServerSupportEndpoints['GetSmartConfiguration']>>,
  ServerSupportHttpApiClient
> = Effect.flatMap(ServerSupportHttpApiClient, (client) =>
  Effect.all(
    [
      client['server-support'].GetSmartConfiguration(),
      client['server-support'].GetCapabilityStatement(),
    ],
    { concurrency: 'unbounded' }
  )
).pipe(
  Effect.map(([smartConfiguration, capabilityStatement]) => ({
    advertisesRegistration: Option.isSome(smartConfiguration.registration_endpoint),
    advertisesSetContext: Array.some(capabilityStatement.rest, ({ operation }) =>
      Array.some(
        operation,
        ({ name, definition }) => name === 'set-context' || definition === SET_CONTEXT_DEFINITION
      )
    ),
  }))
)

/** Whether `serverSupport` is everything this launcher needs. */
const hasWhatTheLauncherNeeds = ({
  advertisesRegistration,
  advertisesSetContext,
}: ServerSupport): boolean => advertisesRegistration && advertisesSetContext

export { hasWhatTheLauncherNeeds, readServerSupport }
export type { ServerSupport }
