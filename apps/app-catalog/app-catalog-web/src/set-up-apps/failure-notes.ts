/** Why reading or changing what is set up on a server failed, for the reader. */

import { ClientRegistration } from '@wildflowerhealthio/app-catalog-core-js/registration'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Match, Option, Schema } from 'effect'

import type { AppChange } from './set-up-apps.ts'

/** Why what is set up couldn't be read. */
const readFailureNoteOf = (failure: unknown): string =>
  isInsufficientScopeBody(failure)
    ? 'Your sign-in isn’t allowed to see which apps are set up. Disconnect, then connect again and allow it.'
    : 'Couldn’t check which apps are set up on your server.'

const REFUSED_REGISTRATION: Readonly<
  Record<ClientRegistration.RegistrationRefused['error'], string>
> = {
  invalid_redirect_uri:
    'Your server wouldn’t add it: its catalog entry doesn’t give a safe address to return you to after signing in.',
  invalid_client_metadata:
    'Your server wouldn’t add it: it didn’t accept this app’s catalog entry.',
}

/** Why `appChange` failed with `failure`, with the server's own words where it gave some. */
const changeFailureNoteOf = (appChange: AppChange, failure: unknown): string => {
  const verb = appChange._tag === 'Add' ? 'add' : 'remove'
  return Match.value(failure).pipe(
    Match.when(
      Schema.is(ClientRegistration.RegistrationRefusedSchema),
      ({ error, error_description: serverSaid }) =>
        serverSaid.pipe(
          Option.map((words) => `${REFUSED_REGISTRATION[error]} It said: “${words}”`),
          Option.getOrElse(() => REFUSED_REGISTRATION[error])
        )
    ),
    Match.when(
      Schema.is(ClientRegistration.ServerDefinedClientSchema),
      () => `Your server sets this app up itself, so you can’t ${verb} it.`
    ),
    Match.when(
      isInsufficientScopeBody,
      () =>
        `Your sign-in isn’t allowed to ${verb} apps. Disconnect, then connect again and allow it.`
    ),
    Match.orElse(() => `Couldn’t ${verb} it. Try again in a moment.`)
  )
}

export { changeFailureNoteOf, readFailureNoteOf }
