import { HttpApi } from '@effect/platform'
import * as HomeScreenEndpoints from './home-screen.ts'
import * as Patients from './patients.ts'
import * as ServerSupport from './server-support.ts'
import * as SetContext from './set-context.ts'

/**
 * The FHIR server's `Basic` endpoints that keep the home screen. See
 * {@link HomeScreenEndpoints}.
 */
const HomeScreenApi = HttpApi.make('HomeScreenApi').add(HomeScreenEndpoints.httpApiGroup)

/** The FHIR server's `Patient` search, which lists who an app can be opened for. See {@link Patients}. */
const PatientsApi = HttpApi.make('PatientsApi').add(Patients.httpApiGroup)

/** HALO's `$set-context`, which mints an app's launch. See {@link SetContext}. */
const SetContextApi = HttpApi.make('SetContextApi').add(SetContext.httpApiGroup)

/** What the signed-in server advertises it serves. See {@link ServerSupport}. */
const ServerSupportApi = HttpApi.make('ServerSupportApi').add(ServerSupport.httpApiGroup)

export {
  HomeScreenApi,
  HomeScreenEndpoints,
  Patients,
  PatientsApi,
  ServerSupport,
  ServerSupportApi,
  SetContext,
  SetContextApi,
}
