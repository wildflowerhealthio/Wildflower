import { defineSliceHttpClient } from '@wildflowerhealthio/shared-structures-core/http-api-definition'

import { PatientsApi } from '../http-api-definition/index.ts'

const patientsHc = defineSliceHttpClient({
  name: 'PatientsHttpApiClient',
  api: PatientsApi,
})

/**
 * Effect Service providing the resolved `PatientsApi` HttpApi client: the
 * FHIR server's `Patient` search. Tokenless: the composing app's
 * `HttpClient` layer sends it to the session's server with its bearer.
 */
class PatientsHttpApiClient extends patientsHc.ClientTag<PatientsHttpApiClient>() {
  static readonly layer = patientsHc.makeLayerFactory(PatientsHttpApiClient)()
}

export { PatientsHttpApiClient }
