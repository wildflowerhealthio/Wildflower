/**
 * Where a catalog app stands with the server the launcher is signed in to:
 * whether it is added, and so whether Browse apps offers to add or remove it.
 *
 * The server's clients are the record of what is added: an app is added when
 * a client holds its client id and was registered for its catalog entry, or
 * for none.
 */

import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Data, Match, Option } from 'effect'

import type { ClientRegistration } from '../http-api-definition/index.ts'

/**
 * Where one catalog app stands with the server. A standing that offers Add
 * or Remove carries the metadata that Add sends, and whose client id Remove
 * deletes.
 */
type CatalogAppStanding = Data.TaggedEnum<{
  /** Its scopes lack `launch`: it starts from its own app, never from the launcher. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  StartsFromItsOwnApp: Record<never, never>
  /**
   * Its entry carries no credentials: there is nothing to add in advance, and
   * its first sign-in asks the Owner to confirm a new app.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ConfirmedAtFirstSignIn: Record<never, never>
  /** Its entry's credentials can't be sent (see `RequestedRegistration.Incomplete`). */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  IncompleteEntry: Record<never, never>
  /** No client holds its client id. */
  NotAdded: { readonly clientMetadata: ClientRegistration.ClientMetadata }
  /** A client holds its client id, registered for this catalog entry. */
  Added: { readonly clientMetadata: ClientRegistration.ClientMetadata }
  /**
   * A client holds its client id, registered for this catalog entry by the
   * server itself, which keeps it: ready to launch, with nothing to add or
   * remove.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ComesWithServer: Record<never, never>
  /**
   * A client holds its client id, registered for no catalog entry: approved
   * at a first sign-in. Adding it fills in the entry.
   */
  AddedOutsideCatalog: { readonly clientMetadata: ClientRegistration.ClientMetadata }
  /** A client holds its client id, registered for another catalog entry. */
  HeldByAnotherApp: { readonly softwareId: string }
}>
const CatalogAppStanding = Data.taggedEnum<CatalogAppStanding>()

/** Whether `app` starts from its own app rather than the launcher: its scopes lack `launch`. */
const startsFromItsOwnApp = (app: AppCatalog.App): boolean =>
  !Array.contains(app.scopes ?? [], 'launch')

/**
 * Where the app asking to be registered with `clientMetadata` stands, given
 * the client the server holds under its client id, if any.
 */
const standingOfStoredClient = (
  clientMetadata: ClientRegistration.ClientMetadata,
  storedClient: Option.Option<ClientRegistration.ClientInformation>
): CatalogAppStanding =>
  storedClient.pipe(
    Option.map(({ software_id: registeredSoftwareId, wildflower_kept: whyServerKeepsIt }) =>
      registeredSoftwareId.pipe(
        Option.map((softwareId) =>
          Match.value(softwareId).pipe(
            Match.when(
              (id) => id !== clientMetadata.software_id,
              () => CatalogAppStanding.HeldByAnotherApp({ softwareId })
            ),
            Match.orElse(() =>
              Option.isSome(whyServerKeepsIt)
                ? CatalogAppStanding.ComesWithServer()
                : CatalogAppStanding.Added({ clientMetadata })
            )
          )
        ),
        Option.getOrElse(() => CatalogAppStanding.AddedOutsideCatalog({ clientMetadata }))
      )
    ),
    Option.getOrElse(() => CatalogAppStanding.NotAdded({ clientMetadata }))
  )

export { CatalogAppStanding, standingOfStoredClient, startsFromItsOwnApp }
