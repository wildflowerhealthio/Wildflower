/**
 * Where a catalog app stands with a server: whether it is added there, and so
 * whether to offer to add or remove it.
 *
 * The server's clients are the record of what is added: an app is added when
 * a client holds its client id and was registered for its catalog entry, or
 * for none.
 */

import { Array, Data, Either, Option } from 'effect'
import type * as AppCatalog from '../app-catalog.ts'

import type * as ClientRegistration from './client-registration.ts'
import { RequestedRegistration, requestedRegistrationOf } from './requested-registration.ts'

/**
 * Where one catalog app stands with the server. A standing that offers Add
 * or Remove carries the metadata that Add sends, and whose client id Remove
 * deletes.
 */
type CatalogAppStanding = Data.TaggedEnum<{
  /** Its scopes lack `launch`: it starts from its own app, never from a launcher. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  StartsFromItsOwnApp: Record<never, never>
  /**
   * Its entry carries no credentials: there is nothing to add in advance, and
   * its first sign-in asks the Owner to confirm a new app.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ConfirmedAtFirstSignIn: Record<never, never>
  /**
   * Its entry asks for a registration the server would refuse, or one that
   * can't be sent (see `RequestedRegistration.Incomplete`).
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IncompleteEntry: Record<never, never>
  /** No client holds its client id. */
  NotAdded: { readonly clientMetadata: ClientRegistration.ClientMetadata }
  /** A client holds its client id, registered for this catalog entry. */
  Added: { readonly clientMetadata: ClientRegistration.ClientMetadata }
  /**
   * A client holds its client id, registered for no catalog entry: seeded,
   * or approved at a first sign-in. Adding it fills in the entry.
   */
  AddedOutsideCatalog: { readonly clientMetadata: ClientRegistration.ClientMetadata }
  /** A client holds its client id, registered for another catalog entry. */
  HeldByAnotherApp: { readonly softwareId: string }
}>
const CatalogAppStanding = Data.taggedEnum<CatalogAppStanding>()

/** Whether `app` starts from its own app rather than a launcher: its scopes lack `launch`. */
const startsFromItsOwnApp = (app: AppCatalog.App): boolean =>
  !Array.contains(app.scopes ?? [], 'launch')

/**
 * Where `app` stands, for an app whose standing no server decides (`Left`);
 * for any other, the metadata its entry asks to be registered with, whose
 * client id the server's client decides it by (`Right`).
 */
const standingBeforeAskingOf = (
  app: AppCatalog.App
): Either.Either<ClientRegistration.ClientMetadata, CatalogAppStanding> =>
  startsFromItsOwnApp(app)
    ? Either.left(CatalogAppStanding.StartsFromItsOwnApp())
    : RequestedRegistration.$match(requestedRegistrationOf(app), {
        NoneInAdvance: () => Either.left(CatalogAppStanding.ConfirmedAtFirstSignIn()),
        Incomplete: () => Either.left(CatalogAppStanding.IncompleteEntry()),
        Requested: ({ clientMetadata }) => Either.right(clientMetadata),
      })

/**
 * Where the app asking to be registered with `clientMetadata` stands, given
 * the client the server holds under its client id, if any.
 */
const standingOfStoredClient = (
  clientMetadata: ClientRegistration.ClientMetadata,
  storedClient: Option.Option<ClientRegistration.ClientInformation>
): CatalogAppStanding =>
  storedClient.pipe(
    Option.map(({ software_id: registeredSoftwareId }) =>
      registeredSoftwareId.pipe(
        Option.map((softwareId) =>
          softwareId === clientMetadata.software_id
            ? CatalogAppStanding.Added({ clientMetadata })
            : CatalogAppStanding.HeldByAnotherApp({ softwareId })
        ),
        Option.getOrElse(() => CatalogAppStanding.AddedOutsideCatalog({ clientMetadata }))
      )
    ),
    Option.getOrElse(() => CatalogAppStanding.NotAdded({ clientMetadata }))
  )

export { CatalogAppStanding, standingBeforeAskingOf, standingOfStoredClient, startsFromItsOwnApp }
