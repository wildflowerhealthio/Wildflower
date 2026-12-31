import type { UseQueryResult } from '@tanstack/react-query'
import { CatalogAppStanding, HomeScreenChangedElsewhere } from '@wildflowerhealthio/apps-core-js'
import { ClientRegistration } from '@wildflowerhealthio/apps-core-js/http-api-definition'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Match, Option, Schema } from 'effect'

import { CatalogAppChangeFailure } from './catalog-app-changes.ts'

const isRegistrationRefused = Schema.is(ClientRegistration.RegistrationRefusedSchema)
const isServerDefinedClient = Schema.is(ClientRegistration.ServerDefinedClientSchema)
const isOwnClient = Schema.is(ClientRegistration.OwnClientSchema)

/** Why an add or remove failed, for the Owner, and the server's own words beneath as detail. */
interface ChangeFailureNote {
  readonly message: string
  /** The server's `error_description`, written for the app's developer. */
  readonly serverSaid: Option.Option<string>
}

/** What the server's refusal of a registration means for the Owner, by its RFC 7591 code. */
const REGISTRATION_REFUSAL_MESSAGES: Readonly<
  Record<ClientRegistration.RegistrationRefused['error'], string>
> = {
  invalid_redirect_uri:
    'Your server wouldn’t add it: its catalog entry doesn’t give a safe address to return you to after signing in. The app’s publisher can correct the entry.',
  // One code for causes the launcher can't tell apart: the entry asks for
  // something the server never accepts, or it disagrees with the client
  // already under this app's id. So no advice; the server's own words follow
  // as detail.
  invalid_client_metadata:
    'Your server wouldn’t add it: it didn’t accept this app’s catalog entry.',
}

/** What the row says about where its app stands, if anything. */
const standingMessageOf = (standing: CatalogAppStanding): Option.Option<string> =>
  CatalogAppStanding.$match(standing, {
    StartsFromItsOwnApp: () => Option.some('Can’t be added here: it connects from its own app.'),
    ConfirmedAtFirstSignIn: () =>
      Option.some(
        'Nothing to add in advance: the first time it signs in, your server will ask you to confirm it.'
      ),
    IncompleteEntry: () => Option.some('Can’t be added: its catalog entry is incomplete.'),
    NotAdded: () => Option.none(),
    Added: () => Option.some('Added.'),
    ComesWithServer: () => Option.some('Comes with your server.'),
    AddedOutsideCatalog: () => Option.some('On your server already, added outside this catalog.'),
    HeldByAnotherApp: () =>
      Option.some('Can’t be added: another app on your server already uses this app’s ID.'),
  })

/** Whether a read of a standing failed because the sign-in may not read clients, which reading again can't mend. */
const readIsForbidden = (failure: unknown): boolean =>
  isInsufficientScopeBody(unwrapFiberFailure(failure))

/** What the row says about its app's standing as read so far, if anything. */
const readingMessageOf = (standing: UseQueryResult<CatalogAppStanding>): Option.Option<string> =>
  Match.value(standing).pipe(
    Match.when({ status: 'pending' }, () => Option.none()),
    Match.when({ status: 'error' }, ({ error }) =>
      Option.some(
        readIsForbidden(error)
          ? 'Your sign-in here isn’t allowed to see which apps are added.'
          : 'Couldn’t check whether it’s added.'
      )
    ),
    Match.when({ status: 'success' }, ({ data }) => standingMessageOf(data)),
    Match.exhaustive
  )

/**
 * What a Browse apps row says about its app, as read so far: where it
 * stands, and, for an app that is ready to open but that the home screen
 * doesn't show, that too.
 */
const noteForBrowseRow = (
  standing: UseQueryResult<CatalogAppStanding>,
  onHomeScreen: Option.Option<boolean>
): Option.Option<string> =>
  standing.status === 'success' && Option.contains(onHomeScreen, false)
    ? Match.value(standing.data).pipe(
        Match.tag('Added', () => Option.some('Added, but not on your home screen.')),
        Match.tag('ComesWithServer', () =>
          Option.some('Comes with your server, but not on your home screen.')
        ),
        Match.orElse(standingMessageOf)
      )
    : readingMessageOf(standing)

const noDetail = (message: string): ChangeFailureNote => ({ message, serverSaid: Option.none() })

/** Why an add failed with `failure`, for the Owner. */
const addFailureNoteOf = (failure: unknown): ChangeFailureNote =>
  Match.value(unwrapFiberFailure(failure)).pipe(
    Match.when(isRegistrationRefused, ({ error, error_description: serverSaid }) => ({
      message: REGISTRATION_REFUSAL_MESSAGES[error],
      serverSaid,
    })),
    Match.when(isServerDefinedClient, () =>
      noDetail('This app can’t be added here: your server sets it up itself.')
    ),
    Match.when(isInsufficientScopeBody, () =>
      noDetail('Your sign-in here isn’t allowed to add apps to your server.')
    ),
    Match.orElse(() => noDetail('Couldn’t add it. Try again in a moment.'))
  )

/** Why a remove failed with `failure`, for the Owner. */
const removeFailureNoteOf = (failure: unknown): ChangeFailureNote =>
  Match.value(unwrapFiberFailure(failure)).pipe(
    Match.when(Match.instanceOf(HomeScreenChangedElsewhere), () =>
      noDetail(
        'Couldn’t remove it: your home screen was changed in another tab or on another device. Try again.'
      )
    ),
    Match.when(isServerDefinedClient, () =>
      noDetail('This app can’t be removed here: your server sets it up itself.')
    ),
    Match.when(isOwnClient, () =>
      noDetail('This app can’t be removed here: it’s the app you’re using now.')
    ),
    Match.when(isInsufficientScopeBody, () =>
      noDetail('Your sign-in here isn’t allowed to remove apps from your server.')
    ),
    Match.orElse(() => noDetail('Couldn’t remove it. Try again in a moment.'))
  )

/** Why an add or remove failed, for the Owner. */
const changeFailureNoteOf: (failure: CatalogAppChangeFailure) => ChangeFailureNote =
  CatalogAppChangeFailure.$match({
    AddFailed: ({ failure }) => addFailureNoteOf(failure),
    RemoveFailed: ({ failure }) => removeFailureNoteOf(failure),
  })

/**
 * Whether `standing` shows that a change that failed took effect all the
 * same: the server made it, and only its answer was lost.
 */
const tookEffect = (
  failure: CatalogAppChangeFailure,
  standing: UseQueryResult<CatalogAppStanding>
): boolean =>
  standing.data !== undefined &&
  CatalogAppStanding.$is(failure._tag === 'AddFailed' ? 'Added' : 'NotAdded')(standing.data)

export { noteForBrowseRow, changeFailureNoteOf, readIsForbidden, readingMessageOf, tookEffect }
export type { ChangeFailureNote }
