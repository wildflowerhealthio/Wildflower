import { HttpApi } from '@effect/platform'
import * as ClientRegistration from './client-registration.ts'
import * as HomeScreenEndpoints from './home-screen.ts'
import * as ServerSupport from './server-support.ts'
import * as SetContext from './set-context.ts'

/**
 * The authorization server's client registration endpoint, which adding and
 * removing a catalog app calls. See {@link ClientRegistration}.
 */
const ClientRegistrationApi = HttpApi.make('ClientRegistrationApi').add(
  ClientRegistration.httpApiGroup
)

/**
 * The FHIR server's `Basic` endpoints that keep the home screen. See
 * {@link HomeScreenEndpoints}.
 */
const HomeScreenApi = HttpApi.make('HomeScreenApi').add(HomeScreenEndpoints.httpApiGroup)

/** HALO's `$set-context`, which mints a catalog app's launch. See {@link SetContext}. */
const SetContextApi = HttpApi.make('SetContextApi').add(SetContext.httpApiGroup)

/** What the signed-in server advertises it serves. See {@link ServerSupport}. */
const ServerSupportApi = HttpApi.make('ServerSupportApi').add(ServerSupport.httpApiGroup)

export {
  ClientRegistration,
  ClientRegistrationApi,
  HomeScreenApi,
  HomeScreenEndpoints,
  ServerSupport,
  ServerSupportApi,
  SetContext,
  SetContextApi,
}
