/**
 * A suggestion: the choice the import plan defaults one record to, and why.
 *
 * @packageDocumentation
 */
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type Array as Arr, Data, type Option } from 'effect'

import type * as Difference from '../differences/difference.ts'
import type * as RecordChoice from './record-choice.ts'

/**
 * Why a record is suggested what it is. Every record has exactly one
 * reason, by what its matches' grades say and nothing else of them. The
 * reason holds the matches it was reached on, and nothing else of a plan
 * entry does ({@link matchesOf}).
 *
 * @remarks
 * Which reason a record gets is `suggestRecord`'s to say. What each holds:
 * - `MatchCertain` and `MatchNotCertain`: `matches`, every server record
 *   matched to the record, each once, best grade first, as Grade gave them.
 * - `MatchCertain` also: what the merge changes of the server record,
 *   found as the record is suggested, each with what has accumulated into
 *   it by then applied. `differences` are those of the record's resource
 *   from it, and `identifiersAdded` those the resource carries and it
 *   lacks (`IdentifierUnion.missingFrom`). A choice or an edit the
 *   reviewer makes since changes neither.
 * - `NamesNoPatient` and `NoMatch`: nothing.
 */
type Reason = Data.TaggedEnum<{
  MatchCertain: {
    readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>
    readonly differences: readonly Difference.Type[]
    readonly identifiersAdded: readonly IdentifierAndReference.QualifiedIdentifierType[]
  }
  MatchNotCertain: { readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesNoPatient: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
}>

const { MatchCertain, MatchNotCertain, NamesNoPatient, NoMatch, $match } = Data.taggedEnum<Reason>()

/** The matches a record suggested for `reason` has: those the reason holds, none for a record with no match. */
const matchesOf: (reason: Reason) => readonly ResourceMatch.Type[] = $match({
  MatchCertain: ({ matches }) => matches,
  MatchNotCertain: ({ matches }) => matches,
  NamesNoPatient: () => [],
  NoMatch: () => [],
})

/** The choice a record defaults to, `None` when it is left undecided, and why. */
interface Type {
  readonly choice: Option.Option<RecordChoice.Type>
  readonly reason: Reason
}

/** The suggestion of `choice`, `None` to leave the record undecided, for `reason`. */
const make = (choice: Option.Option<RecordChoice.Type>, reason: Reason): Type => ({
  choice,
  reason,
})

/**
 * Whether the reviewer is asked about a record suggested for `reason`, which
 * lists it under Needs a decision.
 */
const isAskedOfReviewer = (reason: Reason): boolean =>
  reason._tag === 'MatchNotCertain' || reason._tag === 'NamesNoPatient'

export {
  isAskedOfReviewer,
  make,
  MatchCertain,
  matchesOf,
  MatchNotCertain,
  NamesNoPatient,
  NoMatch,
}
export type { Reason, Type }
