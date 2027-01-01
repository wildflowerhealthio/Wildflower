/**
 * Why adding or removing a catalog app failed, in the words every app that
 * adds and removes them tells the Owner: one wording for each refusal the
 * client registration endpoint declares, and one for any other failure.
 */

import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Match, Option, Schema } from 'effect'

import * as ClientRegistration from './client-registration.ts'

/** Why an add or remove failed, for the Owner, with the server's own words if it gave some. */
interface ChangeFailureReason {
  /** One or two sentences for the Owner. */
  readonly message: string
  /** The server's `error_description`, written for the app's developer. */
  readonly serverSaid: Option.Option<string>
}

const isRegistrationRefused = Schema.is(ClientRegistration.RegistrationRefusedSchema)
const isServerDefinedClient = Schema.is(ClientRegistration.ServerDefinedClientSchema)
const isHostEnsuredClient = Schema.is(ClientRegistration.HostEnsuredClientSchema)
const isOwnClient = Schema.is(ClientRegistration.OwnClientSchema)

/** What the server's refusal of a registration means for the Owner, by its RFC 7591 code. */
const REGISTRATION_REFUSAL_MESSAGES: Readonly<
  Record<ClientRegistration.RegistrationRefused['error'], string>
> = {
  invalid_redirect_uri:
    'Your server wouldn’t add it: its catalog entry doesn’t give a safe address to return you to after signing in. The app’s publisher can correct the entry.',
  // One code for causes the reader can't tell apart: the entry asks for
  // something the server never accepts, or it disagrees with the client
  // already under this app's id. So no advice; the server's own words follow
  // as detail.
  invalid_client_metadata:
    'Your server wouldn’t add it: it didn’t accept this app’s catalog entry.',
}

const withoutServerWords = (message: string): ChangeFailureReason => ({
  message,
  serverSaid: Option.none(),
})

/** Why adding an app failed with `failure`, what `addCatalogApp` failed with. */
const addFailureReasonOf = (failure: unknown): ChangeFailureReason =>
  Match.value(failure).pipe(
    Match.when(isRegistrationRefused, ({ error, error_description: serverSaid }) => ({
      message: REGISTRATION_REFUSAL_MESSAGES[error],
      serverSaid,
    })),
    Match.when(isServerDefinedClient, () =>
      withoutServerWords('This app can’t be added here: your server sets it up itself.')
    ),
    Match.when(isHostEnsuredClient, () =>
      withoutServerWords(
        'This app can’t be added here: your server sets it up itself each time it starts.'
      )
    ),
    Match.when(isInsufficientScopeBody, () =>
      withoutServerWords('Your sign-in here isn’t allowed to add apps to your server.')
    ),
    Match.orElse(() => withoutServerWords('Couldn’t add it. Try again in a moment.'))
  )

/** Why removing an app failed with `failure`, what `removeCatalogApp` failed with. */
const removeFailureReasonOf = (failure: unknown): ChangeFailureReason =>
  Match.value(failure).pipe(
    Match.when(isServerDefinedClient, () =>
      withoutServerWords('This app can’t be removed here: your server sets it up itself.')
    ),
    Match.when(isHostEnsuredClient, () =>
      withoutServerWords(
        'This app can’t be removed here: your server sets it up itself each time it starts.'
      )
    ),
    Match.when(isOwnClient, () =>
      withoutServerWords('This app can’t be removed here: it’s the app you’re using now.')
    ),
    Match.when(isInsufficientScopeBody, () =>
      withoutServerWords('Your sign-in here isn’t allowed to remove apps from your server.')
    ),
    Match.orElse(() => withoutServerWords('Couldn’t remove it. Try again in a moment.'))
  )

export { addFailureReasonOf, removeFailureReasonOf }
export type { ChangeFailureReason }
