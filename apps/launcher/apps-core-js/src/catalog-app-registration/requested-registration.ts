/**
 * The registration a HALO catalog app asks the server for, as RFC 7591
 * client metadata, or why it asks for none the launcher can send.
 */

import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Data, Option } from 'effect'

import type { ClientRegistration } from '../http-api-definition/index.ts'

/** What registration a catalog app's entry asks for. */
type RequestedRegistration = Data.TaggedEnum<{
  /**
   * The entry carries no credentials: nothing to register in advance, and
   * its first sign-in asks the Owner to confirm a new app.
   */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoneInAdvance: Record<never, never>
  /**
   * The entry's credentials can't be sent: they list no redirect URI, which
   * the server requires, or a client id (`.`, `..`) that would rewrite the
   * path of its configuration endpoint.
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
 * The registration `app` asks for, from its `preassignedCredentials`: its
 * client id, redirect URIs, grant types and auth method, its name, its
 * scopes space-separated (absent when the entry lists none), and its catalog
 * `id` as the `software_id`.
 */
const requestedRegistrationOf = (app: AppCatalog.App): RequestedRegistration =>
  Option.fromNullable(app.preassignedCredentials).pipe(
    Option.map(({ clientId, redirectUris, grantTypes, tokenEndpointAuthMethod }) =>
      redirectUris === undefined || Array.contains(PATH_REWRITING_CLIENT_IDS, clientId)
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
            },
          })
    ),
    Option.getOrElse(() => RequestedRegistration.NoneInAdvance())
  )

export { RequestedRegistration, requestedRegistrationOf }
