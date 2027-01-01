/** Why reading or changing what is set up on a server failed, for the reader. */

import {
  addFailureReasonOf,
  removeFailureReasonOf,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Option } from 'effect'

import { AppChange } from './set-up-apps.ts'

/** What the reader can do about a sign-in that may not do something: the page offers to sign in again below. */
const SIGN_IN_AGAIN_ADVICE = 'Sign in again and allow it.'

/** Why what is set up couldn't be read. */
const readFailureNoteOf = (failure: unknown): string =>
  isInsufficientScopeBody(failure)
    ? `Your sign-in isn’t allowed to see which apps are set up. ${SIGN_IN_AGAIN_ADVICE}`
    : 'Couldn’t check which apps are set up on your server.'

/**
 * Why `appChange` failed with `failure`: the registration slice's reason, the
 * advice to sign in again when the sign-in may not make the change, and the
 * server's own words where it gave some, quoted.
 */
const changeFailureNoteOf = (appChange: AppChange, failure: unknown): string => {
  const { message, serverSaid } = AppChange.$match(appChange, {
    Add: () => addFailureReasonOf(failure),
    Remove: () => removeFailureReasonOf(failure),
  })
  return [
    message,
    ...(isInsufficientScopeBody(failure) ? [SIGN_IN_AGAIN_ADVICE] : []),
    ...Option.toArray(Option.map(serverSaid, (words) => `Your server said: “${words}”`)),
  ].join(' ')
}

export { changeFailureNoteOf, readFailureNoteOf }
