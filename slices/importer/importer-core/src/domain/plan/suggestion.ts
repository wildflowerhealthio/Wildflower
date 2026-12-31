/**
 * A suggestion: the choice the import plan defaults one record to, and why.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { type Array as Arr, Data, Option } from 'effect'

import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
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
 * entry does ({@link matchesOf}, {@link matchesWithIncomingRecordsOf}).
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
 * - `MatchesIncomingRecords`: `matchesWithIncomingRecords`, every other
 *   record of the import matched to the record, of any grade, as Grade gave
 *   them. The server holds no match of it. The records that match each other
 *   are asked about in one question (`SamePersonQuestion`), and the record
 *   has no choice until that is answered, however sure its matches are.
 * - `NamesNoPatient` and `NoMatch`: nothing.
 */
type Reason = Data.TaggedEnum<{
  MatchCertain: MergeChanges & {
    readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>
  }
  MatchNotCertain: { readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> }
  MatchesIncomingRecords: {
    readonly matchesWithIncomingRecords: Arr.NonEmptyReadonlyArray<RecordWithMatches.MatchWithIncomingRecord>
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesNoPatient: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
}>

const { MatchCertain, MatchNotCertain, MatchesIncomingRecords, NamesNoPatient, NoMatch, $match } =
  Data.taggedEnum<Reason>()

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

/** The server records matched to a record suggested for `reason`: those the reason holds, none for a record the server holds no match of. */
const matchesOf: (reason: Reason) => readonly ResourceMatch.Type[] = $match({
  MatchCertain: ({ matches }) => matches,
  MatchNotCertain: ({ matches }) => matches,
  MatchesIncomingRecords: () => [],
  NamesNoPatient: () => [],
  NoMatch: () => [],
})

/**
 * The other records of the import a record suggested for `reason` is asked
 * about with: those a `MatchesIncomingRecords` holds, none for any other
 * reason, whose record is not asked about for them.
 */
const matchesWithIncomingRecordsOf: (
  reason: Reason
) => readonly RecordWithMatches.MatchWithIncomingRecord[] = $match({
  MatchCertain: () => [],
  MatchNotCertain: () => [],
  MatchesIncomingRecords: ({ matchesWithIncomingRecords }) => matchesWithIncomingRecords,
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
  { readonly _tag: 'MatchNotCertain' | 'MatchesIncomingRecords' | 'NamesNoPatient' }
>

/**
 * Whether the reviewer is asked about a record suggested for `reason`, which
 * lists it under Needs a decision.
 */
const isAskedOfReviewer = (reason: Reason): reason is AskedOfReviewerReason =>
  $match(reason, {
    MatchCertain: () => false,
    MatchNotCertain: () => true,
    MatchesIncomingRecords: () => true,
    NamesNoPatient: () => true,
    NoMatch: () => false,
  })

/**
 * Whether a record suggested for `reason` keeps an import with no reviewer
 * from writing anything while it has no choice: one asked of the reviewer
 * whose answer decides which server record it merges into, or which other
 * records of the import it is one with. A record that names no patient does
 * not: it is suggested Don't add, which writes nothing of it.
 */
const blocksImportWithNoReviewer: (reason: Reason) => boolean = $match({
  MatchCertain: () => false,
  MatchNotCertain: () => true,
  MatchesIncomingRecords: () => true,
  NamesNoPatient: () => false,
  NoMatch: () => false,
})

export {
  blocksImportWithNoReviewer,
  isAskedOfReviewer,
  make,
  MatchesIncomingRecords,
  matchesOf,
  matchesWithIncomingRecordsOf,
  NamesNoPatient,
  NoMatch,
  reasonForMatches,
}
export type { AskedOfReviewerReason, MatchCertain, MatchNotCertain, MergeChanges, Reason, Type }
