import { defineSliceHttpClient } from '@wildflowerhealthio/shared-structures-core/http-api-definition'

import { HomeScreenApi } from '../http-api-definition/index.ts'

const homeScreenHc = defineSliceHttpClient({
  name: 'HomeScreenHttpApiClient',
  api: HomeScreenApi,
})

/**
 * Effect Service providing the resolved `HomeScreenApi` HttpApi client: the
 * FHIR server's `Basic` endpoints that keep the home screen. Tokenless: the
 * composing app's `HttpClient` layer sends it to the session's server with
 * its bearer.
 */
class HomeScreenHttpApiClient extends homeScreenHc.ClientTag<HomeScreenHttpApiClient>() {
  static readonly layer = homeScreenHc.makeLayerFactory(HomeScreenHttpApiClient)()
}

export { HomeScreenHttpApiClient }
