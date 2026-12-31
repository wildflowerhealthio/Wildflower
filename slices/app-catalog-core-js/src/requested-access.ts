/**
 * What a catalog app asks for, in words, for a person deciding whether to
 * trust it: what it can reach and do, apart from what signing in needs.
 */

import { Array, Option, pipe } from 'effect'

import type { App } from './app-catalog.ts'
import { scopePhraseOf } from './scope-phrase.ts'

/**
 * The scopes that only say who signed in and how the app was opened. Any
 * other counts as access, one such as `offline_access` or
 * `wildflower/launch` included, so nothing that matters to trust is taken
 * for part of signing in.
 */
const SIGN_IN_SCOPES: readonly string[] = [
  'openid',
  'profile',
  'fhirUser',
  'launch',
  'launch/patient',
]

/** What an app's scopes ask for, each phrase once, in its scopes' order. */
interface RequestedAccess {
  /** What it can reach and do: "read and search Observations, for everyone on your server". */
  readonly accessPhrases: readonly string[]
  /** What signing in needs, such as confirming who signed in. */
  readonly signInPhrases: readonly string[]
}

/** `scopes` in words, each phrase once. */
const phrasesOf = (scopes: readonly string[]): readonly string[] =>
  pipe(scopes, Array.map(scopePhraseOf), Array.dedupe)

/** What an app with `scopes` asks for; none when its entry doesn't say. */
const requestedAccessOf = ({ scopes }: Pick<App, 'scopes'>): Option.Option<RequestedAccess> =>
  Option.fromNullable(scopes).pipe(
    Option.map((requestedScopes) => {
      const [accessScopes, signInScopes] = Array.partition(requestedScopes, (scope) =>
        Array.contains(SIGN_IN_SCOPES, scope)
      )
      return { accessPhrases: phrasesOf(accessScopes), signInPhrases: phrasesOf(signInScopes) }
    })
  )

export { requestedAccessOf }
export type { RequestedAccess }
