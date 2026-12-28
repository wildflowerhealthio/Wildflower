/**
 * A suggestion: the choice the import plan defaults one record to, and why.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type Array as Arr, Data, Option } from 'effect'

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
 *   Exactly one of a `MatchCertain`'s is graded `certain`
 *   (`ResourceMatch.onlyCertainMatchAmong`), and a `MatchNotCertain`'s hold
 *   no such one: {@link MatchCertain} and {@link MatchNotCertain} make no
 *   other.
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

const {
  MatchCertain: UncheckedMatchCertain,
  MatchNotCertain: UncheckedMatchNotCertain,
  NamesNoPatient,
  NoMatch,
  $match,
} = Data.taggedEnum<Reason>()

/**
 * The reason of a record merged into its one certain match.
 *
 * @throws When `matches` hold no one certain match
 *   (`ResourceMatch.onlyCertainMatchAmong`): a defect, since the reason
 *   would say what its matches do not.
 */
const MatchCertain: typeof UncheckedMatchCertain = (parts) => {
  if (Option.isNone(ResourceMatch.onlyCertainMatchAmong(parts.matches))) {
    throw new Error('A MatchCertain reason whose matches hold no one certain match')
  }
  return UncheckedMatchCertain(parts)
}

/**
 * The reason of a record with matches, none of them its one certain match.
 *
 * @throws When `matches` hold one certain match
 *   (`ResourceMatch.onlyCertainMatchAmong`): a defect, since the reason
 *   would say what its matches do not.
 */
const MatchNotCertain: typeof UncheckedMatchNotCertain = (parts) => {
  if (Option.isSome(ResourceMatch.onlyCertainMatchAmong(parts.matches))) {
    throw new Error('A MatchNotCertain reason whose matches hold one certain match')
  }
  return UncheckedMatchNotCertain(parts)
}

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

/** A reason the reviewer is asked about a record for ({@link isAskedOfReviewer}). */
type AskedOfReviewerReason = Extract<
  Reason,
  { readonly _tag: 'MatchNotCertain' | 'NamesNoPatient' }
>

/**
 * Whether the reviewer is asked about a record suggested for `reason`, which
 * lists it under Needs a decision.
 */
const isAskedOfReviewer = (reason: Reason): reason is AskedOfReviewerReason =>
  $match(reason, {
    MatchCertain: () => false,
    MatchNotCertain: () => true,
    NamesNoPatient: () => true,
    NoMatch: () => false,
  })

/**
 * Whether a record suggested for `reason` keeps an import with no reviewer
 * from writing anything: one asked of the reviewer whose answer decides
 * which server record it merges into. A match pre-selected for it is
 * pre-selected for a reviewer to see, and with no reviewer nobody sees it.
 * A record that names no patient does not: it is suggested Don't add, which
 * writes nothing of it.
 */
const blocksImportWithNoReviewer: (reason: Reason) => boolean = $match({
  MatchCertain: () => false,
  MatchNotCertain: () => true,
  NamesNoPatient: () => false,
  NoMatch: () => false,
})

export {
  blocksImportWithNoReviewer,
  isAskedOfReviewer,
  make,
  MatchCertain,
  matchesOf,
  MatchNotCertain,
  NamesNoPatient,
  NoMatch,
}
export type { AskedOfReviewerReason, Reason, Type }
