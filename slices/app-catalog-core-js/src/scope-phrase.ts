/**
 * A catalog app's scope in words a person reads, for a list of what the app
 * will be able to ask for.
 */

import { Scope } from '@wildflowerhealthio/scopes-core'
import { Option, Record, String } from 'effect'

/**
 * Whose records each FHIR context covers. The authorization server's pages
 * leave it out of the scopes they name; it is said here because this list is
 * what the Owner trusts an app with, and one person's records are not
 * everyone's.
 */
const WHOSE_RECORDS = {
  patient: 'for one person',
  user: 'for everyone you have access to',
  system: 'for everyone on your server',
}

/**
 * `scope` in words: a resource scope as its verbs, its records and, for
 * health records, whose they are ("read and search Observations, for
 * everyone on your server"), a known scope as its own explanation ("know how
 * the app was launched"), any other as the scope itself. The verbs, records
 * and explanations are `scopes-core`'s words.
 */
const scopePhraseOf = (scope: string): string => {
  const parsed = Scope.parse(scope)
  if (Scope.ResourceScope.isResourceScope(parsed)) {
    const whatItDoes = `${parsed.permission.label().toLowerCase()} ${parsed.resource.pluralLabel()}`
    const [context] = String.split(scope, '/')
    return Record.get<string, string>(WHOSE_RECORDS, context).pipe(
      Option.match({
        onNone: () => whatItDoes,
        onSome: (whoseRecords) => `${whatItDoes}, ${whoseRecords}`,
      })
    )
  }
  if (parsed instanceof Scope.Known) {
    const explanation = parsed.plainExplanation()
    return `${explanation.charAt(0).toLowerCase()}${explanation.slice(1)}`
  }
  return scope
}

export { scopePhraseOf }
