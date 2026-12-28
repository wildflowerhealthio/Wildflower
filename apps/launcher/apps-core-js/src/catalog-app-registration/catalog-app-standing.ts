/**
 * Where a catalog app stands with the server the launcher is signed in to:
 * whether it is added, and so whether Browse apps offers to add or remove it.
 *
 * Until the home screen is kept on the server, the server's clients are the
 * only record of what is added: an app is added when a client holds its
 * client id and was registered for its catalog entry, or for none.
 */

import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Data, Option } from 'effect'

import type { ClientRegistration } from '../http-api-definition/index.ts'

/** Where one catalog app stands with the server. */
type CatalogAppStanding = Data.TaggedEnum<{
  /** Its scopes lack `launch`: it starts from its own app, never from the launcher. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  StartsFromItsOwnApp: Record<never, never>
  /**
   * No client holds its client id; or, for an app whose entry carries no
   * credentials, it hasn't been added on this page.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotAdded: Record<never, never>
  /** A client holds its client id, registered for this catalog entry. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Added: Record<never, never>
  /**
   * A client holds its client id, registered for no catalog entry: seeded,
   * or approved at a first sign-in. Adding it fills in the entry.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  AddedOutsideCatalog: Record<never, never>
  /** A client holds its client id, registered for another catalog entry. */
  HeldByAnotherApp: { readonly softwareId: string }
  /**
   * Added on this page with no registration, its entry carrying no
   * credentials: its first sign-in asks the Owner to confirm a new app.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  AddedWithoutRegistration: Record<never, never>
}>
const CatalogAppStanding = Data.taggedEnum<CatalogAppStanding>()

/** Whether `app` starts from its own app rather than the launcher: its scopes lack `launch`. */
const startsFromItsOwnApp = (app: AppCatalog.App): boolean =>
  !Array.contains(app.scopes ?? [], 'launch')

/**
 * Where `app` stands, given the client the server holds under its client id,
 * if any.
 */
const standingOfStoredClient = (
  app: AppCatalog.App,
  storedClient: Option.Option<ClientRegistration.ClientInformation>
): CatalogAppStanding =>
  storedClient.pipe(
    Option.map(({ software_id: registeredSoftwareId }) =>
      registeredSoftwareId.pipe(
        Option.map((softwareId) =>
          softwareId === app.id
            ? CatalogAppStanding.Added()
            : CatalogAppStanding.HeldByAnotherApp({ softwareId })
        ),
        Option.getOrElse(() => CatalogAppStanding.AddedOutsideCatalog())
      )
    ),
    Option.getOrElse(() => CatalogAppStanding.NotAdded())
  )

export { CatalogAppStanding, standingOfStoredClient, startsFromItsOwnApp }
