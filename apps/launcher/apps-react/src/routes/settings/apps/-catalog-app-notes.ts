import type { UseQueryResult } from '@tanstack/react-query'
import { CatalogAppStanding } from '@wildflowerhealthio/apps-core-js'
import { ClientRegistration } from '@wildflowerhealthio/apps-core-js/http-api-definition'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Data, Match, Option, Schema } from 'effect'

import { CatalogAppChangeFailure } from './-catalog-app-changes.ts'

/** What a catalog app's row says beneath its description. */
type CatalogAppNote = Data.TaggedEnum<{
  /** Where the app stands. */
  Standing: { readonly message: string }
  /**
   * Why its last add or remove failed, and what the Owner can do about it;
   * `serverSaid` is the server's own sentence, written for the app's
   * developer, shown as detail.
   */
  ChangeFailed: { readonly message: string; readonly serverSaid: Option.Option<string> }
}>
const CatalogAppNote = Data.taggedEnum<CatalogAppNote>()

const isRegistrationRefused = Schema.is(ClientRegistration.RegistrationRefusedSchema)
const isServerDefinedClient = Schema.is(ClientRegistration.ServerDefinedClientSchema)
const isOwnClient = Schema.is(ClientRegistration.OwnClientSchema)

/** What the server's refusal of a registration means for the Owner, by its RFC 7591 code. */
const REGISTRATION_REFUSAL_MESSAGES: Readonly<
  Record<ClientRegistration.RegistrationRefused['error'], string>
> = {
  invalid_redirect_uri:
    'Your server wouldn’t add it: its catalog entry gives an address your server won’t send a sign-in back to. The app’s publisher can correct the entry.',
  // One code for two causes the launcher can't tell apart: another client
  // holds this entry's id, or the client under this app's id was registered
  // with less than the entry asks for. So no advice; the server's own words
  // follow as detail.
  invalid_client_metadata:
    'Your server wouldn’t add it: something already on your server conflicts with this app’s catalog entry.',
}

/** What the row says about where its app stands, if anything. */
const standingMessageOf = (standing: CatalogAppStanding): Option.Option<string> =>
  CatalogAppStanding.$match(standing, {
    StartsFromItsOwnApp: () => Option.some('Starts from its own app, not from the launcher.'),
    NotAdded: () => Option.none(),
    Added: () => Option.some('Added.'),
    AddedOutsideCatalog: () =>
      Option.some('Already on your server, but not added from this catalog.'),
    HeldByAnotherApp: () =>
      Option.some('Can’t be added: another app on your server already uses its sign-in.'),
    AddedWithoutRegistration: () =>
      Option.some(
        'Added. The first time it signs in, your server will say it has never been seen before and ask you to confirm it.'
      ),
  })

/** What the row says about an add that failed with `failure`. */
const addFailureNoteOf = (failure: unknown): CatalogAppNote =>
  Match.value(unwrapFiberFailure(failure)).pipe(
    Match.when(isRegistrationRefused, ({ error, error_description: serverSaid }) =>
      CatalogAppNote.ChangeFailed({ message: REGISTRATION_REFUSAL_MESSAGES[error], serverSaid })
    ),
    Match.when(isServerDefinedClient, () =>
      CatalogAppNote.ChangeFailed({
        message: 'This app can’t be added here: your server sets it up itself.',
        serverSaid: Option.none(),
      })
    ),
    Match.when(isInsufficientScopeBody, () =>
      CatalogAppNote.ChangeFailed({
        message: 'This browser isn’t allowed to add apps to your server.',
        serverSaid: Option.none(),
      })
    ),
    Match.orElse(() =>
      CatalogAppNote.ChangeFailed({
        message: 'Couldn’t add it. Try again in a moment.',
        serverSaid: Option.none(),
      })
    )
  )

/** What the row says about a remove that failed with `failure`. */
const removeFailureNoteOf = (failure: unknown): CatalogAppNote =>
  Match.value(unwrapFiberFailure(failure)).pipe(
    Match.when(isServerDefinedClient, () =>
      CatalogAppNote.ChangeFailed({
        message: 'This app can’t be removed here: your server sets it up itself.',
        serverSaid: Option.none(),
      })
    ),
    Match.when(isOwnClient, () =>
      CatalogAppNote.ChangeFailed({
        message: 'This app can’t be removed here: it’s the app you’re using now.',
        serverSaid: Option.none(),
      })
    ),
    Match.when(isInsufficientScopeBody, () =>
      CatalogAppNote.ChangeFailed({
        message: 'This browser isn’t allowed to remove apps from your server.',
        serverSaid: Option.none(),
      })
    ),
    Match.orElse(() =>
      CatalogAppNote.ChangeFailed({
        message: 'Couldn’t remove it. Try again in a moment.',
        serverSaid: Option.none(),
      })
    )
  )

/**
 * What a catalog app's row says beneath its description: why its last add
 * or remove failed, while it did; otherwise where it stands, once read.
 */
const catalogAppNoteOf = (
  standing: UseQueryResult<CatalogAppStanding>,
  changeFailure: Option.Option<CatalogAppChangeFailure>
): Option.Option<CatalogAppNote> =>
  changeFailure.pipe(
    Option.map(
      CatalogAppChangeFailure.$match({
        AddFailed: ({ failure }) => addFailureNoteOf(failure),
        RemoveFailed: ({ failure }) => removeFailureNoteOf(failure),
      })
    ),
    Option.orElse(() =>
      Match.value(standing).pipe(
        Match.when({ status: 'pending' }, () => Option.none()),
        Match.when({ status: 'error' }, () => Option.some('Couldn’t check whether it’s added.')),
        Match.when({ status: 'success' }, ({ data }) => standingMessageOf(data)),
        Match.exhaustive,
        Option.map((message) => CatalogAppNote.Standing({ message }))
      )
    )
  )

export { CatalogAppNote, catalogAppNoteOf }
