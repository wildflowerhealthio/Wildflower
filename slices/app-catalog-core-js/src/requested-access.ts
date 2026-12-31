/**
 * What a catalog app asks to reach, in words, for a person deciding whether
 * to trust it: the records it reads and changes, apart from what every
 * sign-in needs.
 */

import { Scope } from '@wildflowerhealthio/scopes-core'
import { Array, pipe } from 'effect'

import type { App } from './app-catalog.ts'
import { scopePhraseOf } from './scope-phrase.ts'

/** What an app's scopes ask for, each phrase once, in its scopes' order. */
interface RequestedAccess {
  /** What it may do with records: "read and search Observations, for everyone on your server". */
  readonly recordPhrases: readonly string[]
  /** The rest, such as knowing who signed in and how the app was launched. */
  readonly signInPhrases: readonly string[]
}

/** `scopes` in words, each phrase once. */
const phrasesOf = (scopes: readonly string[]): readonly string[] =>
  pipe(scopes, Array.map(scopePhraseOf), Array.dedupe)

/** What an app with `scopes` asks for: nothing of either kind for an entry that lists no scopes. */
const requestedAccessOf = ({ scopes = [] }: Pick<App, 'scopes'>): RequestedAccess => {
  const [signInScopes, recordScopes] = Array.partition(scopes, (scope) =>
    Scope.ResourceScope.isResourceScope(Scope.parse(scope))
  )
  return { recordPhrases: phrasesOf(recordScopes), signInPhrases: phrasesOf(signInScopes) }
}

export { requestedAccessOf }
export type { RequestedAccess }
