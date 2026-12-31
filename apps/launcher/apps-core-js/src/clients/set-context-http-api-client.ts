import { defineSliceHttpClient } from '@wildflowerhealthio/shared-structures-core/http-api-definition'

import { SetContextApi } from '../http-api-definition/index.ts'

const setContextHc = defineSliceHttpClient({
  name: 'SetContextHttpApiClient',
  api: SetContextApi,
})

/**
 * Effect Service providing the resolved `SetContextApi` HttpApi client:
 * HALO's `$set-context` at the FHIR server. Tokenless: the composing app's
 * `HttpClient` layer sends it to the session's server with the bearer whose
 * `wildflower/launch` it checks.
 */
class SetContextHttpApiClient extends setContextHc.ClientTag<SetContextHttpApiClient>() {
  static readonly layer = setContextHc.makeLayerFactory(SetContextHttpApiClient)()
}

export { SetContextHttpApiClient }
