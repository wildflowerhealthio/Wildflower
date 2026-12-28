import { HttpApi } from '@effect/platform'
import * as AppsAdmin from './apps-admin.ts'
import * as Apps from './apps.ts'
import * as ClientRegistration from './client-registration.ts'
import * as HomeScreenEndpoints from './home-screen.ts'
import * as Schemas from './schemas.ts'
import * as ServerSupport from './server-support.ts'
import * as SetContext from './set-context.ts'

/**
 * Read + launch surface — `ListApps` + `LaunchApp`. Carries no TS-side
 * middleware; the canonical host scope-gates `ListApps` on `wildflower/Apps.r` and
 * mounts `LaunchApp` behind the `wildflower/launch` scope gate. See {@link Apps}
 * and `docs/Apps/Explanation.md` §"Auth posture".
 */
const AppsApi = HttpApi.make('AppsApi').add(Apps.httpApiGroup)

/**
 * Owner-only surface — app writes (create / update / delete). The composing
 * app (e.g. `wildflower-server`) applies `RequireAuthMiddleware` to this
 * `HttpApi`; slice cores stay free of auth deps.
 */
const AppsAdminApi = HttpApi.make('AppsAdminApi').add(AppsAdmin.httpApiGroup)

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
  AppsApi,
  AppsAdminApi,
  Apps,
  AppsAdmin,
  ClientRegistration,
  ClientRegistrationApi,
  HomeScreenApi,
  HomeScreenEndpoints,
  Schemas,
  ServerSupport,
  ServerSupportApi,
  SetContext,
  SetContextApi,
}
