import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'

/**
 * What a banner shows for `failure`, what something that reads the list of
 * clients, or writes the home screen, failed with: a sign-in without the scope, which the app's own
 * renderer names and offers to ask for, or else `sentence`, never the
 * failure itself.
 */
const missingScopeOr = (sentence: string, failure: unknown): unknown => {
  const cause = unwrapFiberFailure(failure)
  return isInsufficientScopeBody(cause) ? cause : sentence
}

export { missingScopeOr }
