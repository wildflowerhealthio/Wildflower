/**
 * A suggestion: the choice the import plan defaults one record to, and why.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { type Array as Arr, Data, Option } from 'effect'

import type * as Difference from '../differences/difference.ts'
import type * as RecordChoice from './record-choice.ts'

/**
 * What the merge a `MatchCertain` suggests changes of the server record,
 * found as the record is suggested, each with what has accumulated into it
 * by then applied: `differences`, those of the record's resource from it,
 * and `identifiersAdded`, those the resource carries and it lacks
 * (`IdentifierUnion.missingFrom`). A choice or an edit the reviewer makes
 * since changes neither.
 */
interface MergeChanges {
  readonly differences: readonly Difference.Type[]
  readonly identifiersAdded: readonly IdentifierAndReference.QualifiedIdentifierType[]
}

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
 *   no such one: {@link reasonForMatches} makes both, and nothing else
 *   does.
 * - `MatchCertain` also: what the merge changes of the server record
 *   ({@link MergeChanges}).
 * - `NamesNoPatient` and `NoMatch`: nothing.
 * - SKETCH (#1470). `MatchesIncomingRecords`, the one new case: the server
 *   holds no match of the record, and at least one other record of the
 *   import is a match of it, of any grade. It holds those matches as Grade
 *   gave them. The record is asked about with its group, in one question
 *   (`SamePersonQuestion`), and has no choice until that is answered. A
 *   certain match is asked about too: no record is combined with another
 *   unless a reviewer says so.
 */
type Reason = Data.TaggedEnum<{
  MatchCertain: MergeChanges & {
    readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>
  }
  MatchNotCertain: { readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> }
  // SKETCH (#1470)
  MatchesIncomingRecords: {
    readonly matchesWithIncomingRecords: Arr.NonEmptyReadonlyArray<RecordWithMatches.MatchWithIncomingRecord>
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesNoPatient: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
}>

const { MatchCertain, MatchNotCertain, NamesNoPatient, NoMatch, $match } = Data.taggedEnum<Reason>()

type MatchCertain = ReturnType<typeof MatchCertain>
type MatchNotCertain = ReturnType<typeof MatchNotCertain>

/**
 * The reason of a record with `matches`, as they say it: `MatchCertain`
 * when exactly one of them is graded `certain`
 * (`ResourceMatch.onlyCertainMatchAmong`), holding what `changesOfMergeInto`
 * gives of that one; else `MatchNotCertain`. The one way either is made, so
 * a reason never says what its matches do not.
 *
 * @param changesOfMergeInto - What merging the record into its certain match
 *   changes of it; called only for a record that has one
 */
const reasonForMatches = (
  matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>,
  changesOfMergeInto: (certainMatch: FhirResourceWithId) => MergeChanges
): MatchCertain | MatchNotCertain =>
  Option.match(ResourceMatch.onlyCertainMatchAmong(matches), {
    onSome: (certainMatch): MatchCertain =>
      MatchCertain({ matches, ...changesOfMergeInto(certainMatch) }),
    onNone: () => MatchNotCertain({ matches }),
  })

/** The matches a record suggested for `reason` has: those the reason holds, none for a record with no match. */
const matchesOf: (reason: Reason) => readonly ResourceMatch.Type[] = $match({
  MatchCertain: ({ matches }) => matches,
  MatchNotCertain: ({ matches }) => matches,
  NamesNoPatient: () => [],
  NoMatch: () => [],
})

// SKETCH (#1470). For `MatchesIncomingRecords`: `matchesOf` gives none (it
// stays the server records alone), `isAskedOfReviewer` is true, and so is
// `blocksImportWithNoReviewer`.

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
 * which server record it merges into. A record that names no patient does not: it is suggested Don't add, which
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
  matchesOf,
  NamesNoPatient,
  NoMatch,
  reasonForMatches,
}
export type { AskedOfReviewerReason, MatchCertain, MatchNotCertain, MergeChanges, Reason, Type }
