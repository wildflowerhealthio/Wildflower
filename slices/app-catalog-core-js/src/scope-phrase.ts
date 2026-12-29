/**
 * A catalog app's scope in words a person reads, for a list of what the app
 * will be able to ask for.
 */

import { Scope } from '@wildflowerhealthio/scopes-core'

/**
 * `scope` in words: a resource scope as its verbs and records ("read and
 * search Observations"), a known scope as its own explanation ("know how the
 * app was launched"), any other as the scope itself. The words are
 * `scopes-core`'s, as the authorization server's pages compose them
 * (`scopes-react`'s `fluentScope`, then `Known.plainExplanation`).
 */
const scopePhraseOf = (scope: string): string => {
  const parsed = Scope.parse(scope)
  if (Scope.ResourceScope.isResourceScope(parsed)) {
    return `${parsed.permission.label().toLowerCase()} ${parsed.resource.pluralLabel()}`
  }
  if (parsed instanceof Scope.Known) {
    const explanation = parsed.plainExplanation()
    return `${explanation.charAt(0).toLowerCase()}${explanation.slice(1)}`
  }
  return scope
}

export { scopePhraseOf }
