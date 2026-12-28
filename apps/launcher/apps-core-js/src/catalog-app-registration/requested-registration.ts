/**
 * The registration a HALO catalog app asks the server for, as RFC 7591
 * client metadata.
 */

import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Option } from 'effect'

import type { ClientRegistration } from '../http-api-definition/index.ts'

/**
 * The client metadata `app` asks to be registered with, from its
 * `preassignedCredentials`: its client id, redirect URIs, grant types and
 * auth method, its name, its scopes space-separated, and its catalog `id` as
 * the `software_id`. None for an app whose entry carries no credentials: it
 * asks for no registration, so its first sign-in reaches the Owner as an app
 * the server has never seen.
 */
const clientMetadataIfPreassigned = (
  app: AppCatalog.App
): Option.Option<ClientRegistration.ClientMetadata> =>
  Option.fromNullable(app.preassignedCredentials).pipe(
    Option.map(({ clientId, redirectUris, grantTypes, tokenEndpointAuthMethod }) => ({
      client_id: clientId,
      redirect_uris: Option.fromNullable(redirectUris),
      grant_types: grantTypes,
      token_endpoint_auth_method: tokenEndpointAuthMethod,
      client_name: app.name,
      scope: Option.fromNullable(app.scopes).pipe(Option.map(Array.join(' '))),
      software_id: app.id,
    }))
  )

export { clientMetadataIfPreassigned }
