import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'

/**
 * What a banner shows for `failure`, which a read of the list of clients
 * or a write of the home screen failed with. A sign-in without the scope is
 * shown by the app's own renderer, which names the scope and offers to ask
 * for it. Anything else is shown as `sentence`, never the failure itself.
 */
const missingScopeOr = (sentence: string, failure: unknown): unknown => {
  const cause = unwrapFiberFailure(failure)
  return isInsufficientScopeBody(cause) ? cause : sentence
}

export { missingScopeOr }
