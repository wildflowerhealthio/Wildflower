import { defineSliceHttpClient } from '@wildflowerhealthio/shared-structures-core/http-api-definition'

import { ServerSupportApi } from '../http-api-definition/index.ts'

const serverSupportHc = defineSliceHttpClient({
  name: 'ServerSupportHttpApiClient',
  api: ServerSupportApi,
})

/**
 * Effect Service providing the resolved `ServerSupportApi` HttpApi client:
 * the signed-in server's SMART configuration and CapabilityStatement.
 * Tokenless: the composing app's `HttpClient` layer sends it to the
 * session's server.
 */
class ServerSupportHttpApiClient extends serverSupportHc.ClientTag<ServerSupportHttpApiClient>() {
  static readonly layer = serverSupportHc.makeLayerFactory(ServerSupportHttpApiClient)()
}

export { ServerSupportHttpApiClient }
