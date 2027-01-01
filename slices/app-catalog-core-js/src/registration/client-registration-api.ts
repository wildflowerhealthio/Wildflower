import { HttpApi } from '@effect/platform'

import * as ClientRegistration from './client-registration.ts'

/**
 * The authorization server's client registration endpoint, which adding and
 * removing a catalog app calls. See {@link ClientRegistration}.
 */
const ClientRegistrationApi = HttpApi.make('ClientRegistrationApi').add(
  ClientRegistration.httpApiGroup
)

export { ClientRegistrationApi }
