import { defineSliceHttpClient } from '@wildflowerhealthio/shared-structures-core/http-api-definition'

import { ClientRegistrationApi } from '../http-api-definition/index.ts'

const registrationHc = defineSliceHttpClient({
  name: 'ClientRegistrationHttpApiClient',
  api: ClientRegistrationApi,
})

/**
 * Effect Service providing the resolved `ClientRegistrationApi` HttpApi
 * client: the authorization server's client registration endpoint. Tokenless:
 * the composing app's `HttpClient` layer sends it to the session's server
 * with the bearer whose `wildflower/Client.*` scopes it checks.
 */
class ClientRegistrationHttpApiClient extends registrationHc.ClientTag<ClientRegistrationHttpApiClient>() {
  static readonly layer = registrationHc.makeLayerFactory(ClientRegistrationHttpApiClient)()
}

export { ClientRegistrationHttpApiClient }
