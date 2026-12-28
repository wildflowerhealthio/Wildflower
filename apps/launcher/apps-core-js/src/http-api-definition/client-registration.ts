/**
 * The authorization server's client registration endpoint, RFC 7591 and RFC
 * 7592 under `/authorization/register`, as the launcher calls it to add and
 * remove a catalog app. Behind the Owner's session: registering takes
 * `wildflower/Client.c`, reading `wildflower/Client.r` and deleting
 * `wildflower/Client.d`, each a `403 InsufficientScope` when the token lacks it.
 *
 * Namespace module (`import { ClientRegistration } from '@wildflowerhealthio/apps-core-js/http-api-definition'`):
 * the request body is `ClientRegistration.ClientMetadataSchema`, the answer
 * `ClientRegistration.ClientInformationSchema`, each refusal its own schema.
 *
 * @remarks
 * Defined here, beside the launcher, until the authorization server's
 * committed OpenAPI snapshot holds these routes; then it belongs in
 * `authorization-core`'s `access-management` group, under its drift test.
 */

import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from '@effect/platform'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { InsufficientScopeSchema } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Schema } from 'effect'

import { EndpointMissingSchema } from './endpoint-missing.ts'

/**
 * RFC 7591 §2 client metadata, `RegisterClient`'s body: the registration a
 * catalog app asks for, in the RFC's names. `client_id` is the server's one
 * addition to the RFC: the app is registered under the id it compiles in.
 * `token_endpoint_auth_method` is always sent, because the server refuses
 * the RFC's default (`client_secret_basic`): it registers public clients
 * only, `none`.
 */
const ClientMetadataSchema = Schema.Struct({
  client_id: Schema.String,
  /** Where the client may send the Owner back after sign-in: at least one, as the server requires. */
  redirect_uris: Schema.NonEmptyArray(Schema.String),
  grant_types: Schema.Array(AppCatalog.GrantType),
  token_endpoint_auth_method: AppCatalog.TokenEndpointAuthMethod,
  /** The name the server's consent card shows. */
  client_name: Schema.String,
  /** The scopes the app may ask for, space-separated; absent when the catalog lists none. */
  scope: Schema.optionalWith(Schema.String, { as: 'Option' }),
  /** The HALO catalog entry the client is registered for: the entry's `id`. */
  software_id: Schema.String,
})
type ClientMetadata = typeof ClientMetadataSchema.Type

/**
 * RFC 7591 §3.2.1 client information response: the client as the server
 * stores it, which every route here answers with. Read only for its
 * `software_id`, the one field the launcher uses; the server also sends the
 * client id, name, redirect URIs, grant types, scope, auth method,
 * `client_id_issued_at` and `registration_client_uri`.
 */
const ClientInformationSchema = Schema.Struct({
  /** The catalog entry the client was registered for; none when it was registered any other way. */
  software_id: Schema.optionalWith(Schema.String, { as: 'Option', nullable: true }),
})
type ClientInformation = typeof ClientInformationSchema.Type

/**
 * RFC 7591 §3.2.2's `400`: the server refused the metadata, and wrote
 * nothing. `error_description` is a sentence for the app's developer.
 */
const RegistrationRefusedSchema = Schema.Struct({
  error: Schema.Literal('invalid_redirect_uri', 'invalid_client_metadata'),
  error_description: Schema.optionalWith(Schema.String, { as: 'Option', nullable: true }),
})
type RegistrationRefused = typeof RegistrationRefusedSchema.Type

/**
 * `403` for a client the server defines itself (its own app's, the
 * browser-session client, the FHIR server UI's), which can be neither
 * registered over nor deleted here.
 */
const ServerDefinedClientSchema = Schema.Struct({
  error: Schema.Literal('ServerDefinedClient'),
  clientId: Schema.String,
})
type ServerDefinedClient = typeof ServerDefinedClientSchema.Type

/** `403` for deleting the client the caller's own token was issued to. */
const OwnClientSchema = Schema.Struct({
  error: Schema.Literal('OwnClient'),
  clientId: Schema.String,
})
type OwnClient = typeof OwnClientSchema.Type

/** `404` for a `client_id` no client holds. */
const ClientNotFoundSchema = Schema.Struct({
  error: Schema.Literal('ClientNotFound'),
  clientId: Schema.String,
})
type ClientNotFound = typeof ClientNotFoundSchema.Type

/**
 * A client's id as its configuration endpoint's path segment: the server
 * takes any string as a `client_id`, so it is percent-encoded to stay one
 * segment.
 */
const ClientIdPathSchema = Schema.Struct({ clientId: Schema.StringFromUriComponent })

/**
 * - `RegisterClient`: `201` with a new client; `200` when a client already
 *   holds the `client_id` and the metadata is within its registration, its
 *   blanks (a `software_id`, a name still equal to its id) filled. Metadata
 *   outside it, a `software_id` other than the one it holds, or one another
 *   client holds, is a `400 invalid_client_metadata`.
 * - `GetClient`: the client as stored.
 * - `DeleteClient`: `204`, the client signed out everywhere and deleted with
 *   everything it held.
 *
 * A `404` that is not `ClientNotFound` is `EndpointMissing`: the server is
 * older than the endpoint.
 */
const httpApiGroup = HttpApiGroup.make('client-registration', { topLevel: false })
  .add(
    HttpApiEndpoint.post('RegisterClient', '/register')
      .setPayload(ClientMetadataSchema)
      .addSuccess(ClientInformationSchema, { status: 201 })
      .addSuccess(ClientInformationSchema, { status: 200 })
      .addError(RegistrationRefusedSchema, { status: 400 })
      .addError(ServerDefinedClientSchema, { status: 403 })
      .addError(InsufficientScopeSchema, { status: 403 })
      .addError(EndpointMissingSchema, { status: 404 })
  )
  .add(
    HttpApiEndpoint.get('GetClient', '/register/:clientId')
      .setPath(ClientIdPathSchema)
      .addSuccess(ClientInformationSchema)
      .addError(InsufficientScopeSchema, { status: 403 })
      .addError(ClientNotFoundSchema, { status: 404 })
      .addError(EndpointMissingSchema, { status: 404 })
  )
  .add(
    HttpApiEndpoint.del('DeleteClient', '/register/:clientId')
      .setPath(ClientIdPathSchema)
      .addSuccess(HttpApiSchema.NoContent)
      .addError(ServerDefinedClientSchema, { status: 403 })
      .addError(OwnClientSchema, { status: 403 })
      .addError(InsufficientScopeSchema, { status: 403 })
      .addError(ClientNotFoundSchema, { status: 404 })
      .addError(EndpointMissingSchema, { status: 404 })
  )
  .prefix('/authorization')

export {
  ClientIdPathSchema,
  ClientInformationSchema,
  ClientMetadataSchema,
  ClientNotFoundSchema,
  httpApiGroup,
  OwnClientSchema,
  RegistrationRefusedSchema,
  ServerDefinedClientSchema,
}
export type {
  ClientInformation,
  ClientMetadata,
  ClientNotFound,
  OwnClient,
  RegistrationRefused,
  ServerDefinedClient,
}
