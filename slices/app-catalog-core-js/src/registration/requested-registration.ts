/**
 * The registration a HALO catalog app asks the server for, as RFC 7591
 * client metadata, or why it asks for none that can be sent.
 */

import { Array, Data, Option } from 'effect'
import type * as AppCatalog from '../app-catalog.ts'

import type * as ClientRegistration from './client-registration.ts'

/** What registration a catalog app's entry asks for. */
type RequestedRegistration = Data.TaggedEnum<{
  /**
   * The entry carries no credentials: nothing to register in advance, and
   * its first sign-in asks the Owner to confirm a new app.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoneInAdvance: Record<never, never>
  /**
   * The entry asks for a registration the server would refuse, or one that
   * can't be sent: its credentials list no redirect URI, which the server
   * requires, or a client id (`.`, `..`) that would rewrite the path of its
   * configuration endpoint; or one of its scopes holds whitespace, which the
   * server would read as several scopes; or its `launchUrl` holds a fragment,
   * which the server refuses as the page a launcher opens.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Incomplete: Record<never, never>
  /** The metadata the entry's credentials ask to be registered with. */
  Requested: { readonly clientMetadata: ClientRegistration.ClientMetadata }
}>
const RequestedRegistration = Data.taggedEnum<RequestedRegistration>()

/** Client ids that survive percent-encoding as a path segment and then rewrite the path. */
const PATH_REWRITING_CLIENT_IDS: readonly string[] = ['.', '..']

/**
 * Whitespace as the server splits a scope string on it (Unicode
 * `White_Space`; `\s` leaves out U+0085). A scope holding any would be
 * registered as several scopes and shown to the Owner as one.
 */
const SERVER_SCOPE_SEPARATOR = /[\s\u0085]/u

const holdsSeveralScopes = (scope: string): boolean => SERVER_SCOPE_SEPARATOR.test(scope)

/**
 * Whether `launchUrl` holds a fragment, an empty one included, which the
 * server refuses in an `initiate_login_uri`. A `LaunchUrl` is written
 * canonically, so a `#` in it can only start its fragment.
 */
const holdsFragment = (launchUrl: AppCatalog.LaunchUrl): boolean => launchUrl.includes('#')

/**
 * The registration `app` asks for, from its `preassignedCredentials`: its
 * client id, redirect URIs, grant types and auth method, its name, its
 * scopes space-separated (absent when the entry lists none), its catalog `id`
 * as the `software_id`, and its launch page and icon. The server keeps the
 * launch page and icon sent when the app was added, and a later add fills
 * only those it lacks, so a launcher can show and open an added app without
 * the catalog, from what was sent then.
 */
const requestedRegistrationOf = (app: AppCatalog.App): RequestedRegistration =>
  Option.fromNullable(app.preassignedCredentials).pipe(
    Option.map(({ clientId, redirectUris, grantTypes, tokenEndpointAuthMethod }) =>
      redirectUris === undefined ||
      Array.contains(PATH_REWRITING_CLIENT_IDS, clientId) ||
      Array.some(app.scopes ?? [], holdsSeveralScopes) ||
      Option.exists(Option.fromNullable(app.launchUrl), holdsFragment)
        ? RequestedRegistration.Incomplete()
        : RequestedRegistration.Requested({
            clientMetadata: {
              client_id: clientId,
              redirect_uris: redirectUris,
              grant_types: grantTypes,
              token_endpoint_auth_method: tokenEndpointAuthMethod,
              client_name: app.name,
              scope: Option.fromNullable(app.scopes).pipe(Option.map(Array.join(' '))),
              software_id: app.id,
              initiate_login_uri: Option.fromNullable(app.launchUrl),
              logo_uri: app.iconUrl,
            },
          })
    ),
    Option.getOrElse(() => RequestedRegistration.NoneInAdvance())
  )

export { RequestedRegistration, requestedRegistrationOf }
