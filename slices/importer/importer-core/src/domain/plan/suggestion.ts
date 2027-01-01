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
 * - `AskedWhetherSamePerson`, `NamesNoPatient` and `NoMatch`: nothing. The
 *   first is a record of a same-person question
 *   (`SamePersonQuestion.questionsAbout`), whose answer decides it.
 * - `SamePersonMayBeExisting`: `existingRecords`, the server records matched
 *   to the records it may be one person with, though none matches it
 *   (`SamePersonQuestion.existingRecordsOfGroupByKey`).
 */
type Reason = Data.TaggedEnum<{
  MatchCertain: MergeChanges & {
    readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>
  }
  MatchNotCertain: { readonly matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> }
  SamePersonMayBeExisting: {
    readonly existingRecords: Arr.NonEmptyReadonlyArray<FhirResourceWithId>
  }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  AskedWhetherSamePerson: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NamesNoPatient: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoMatch: Record<never, never>
}>

const {
  AskedWhetherSamePerson,
  MatchCertain,
  MatchNotCertain,
  NamesNoPatient,
  NoMatch,
  SamePersonMayBeExisting,
  $match,
} = Data.taggedEnum<Reason>()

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
  SamePersonMayBeExisting: () => [],
  AskedWhetherSamePerson: () => [],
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

/** A reason the reviewer is asked about a record alone for ({@link isAskedOfReviewer}). */
type AskedOfReviewerReason = Extract<
  Reason,
  { readonly _tag: 'MatchNotCertain' | 'SamePersonMayBeExisting' | 'NamesNoPatient' }
>

/**
 * Whether the reviewer is asked about a record suggested for `reason` on a
 * card of its own, under Needs a decision. One asked about with others
 * (`AskedWhetherSamePerson`) is on its question's card.
 */
const isAskedOfReviewer = (reason: Reason): reason is AskedOfReviewerReason =>
  $match(reason, {
    MatchCertain: () => false,
    MatchNotCertain: () => true,
    SamePersonMayBeExisting: () => true,
    AskedWhetherSamePerson: () => false,
    NamesNoPatient: () => true,
    NoMatch: () => false,
  })

/** Whether a record suggested for `reason` is the reviewer's to decide: on a card of its own ({@link isAskedOfReviewer}), or on its question's (`AskedWhetherSamePerson`). */
const isLeftToReviewer = (reason: Reason): boolean =>
  isAskedOfReviewer(reason) || reason._tag === 'AskedWhetherSamePerson'

/**
 * Whether a record suggested for `reason` keeps an import with no reviewer
 * from writing anything: one asked of the reviewer whose answer decides
 * which server record it merges into. A record that names no patient does
 * not: it is suggested Don't add, which writes nothing of it. Nor does one
 * that may be one person with another: with nobody to ask, each is saved as
 * their own ({@link isSavedAsNewWithNoReviewer}).
 */
const blocksImportWithNoReviewer: (reason: Reason) => boolean = $match({
  MatchCertain: () => false,
  MatchNotCertain: () => true,
  SamePersonMayBeExisting: () => false,
  AskedWhetherSamePerson: () => false,
  NamesNoPatient: () => false,
  NoMatch: () => false,
})

/** Whether a record suggested for `reason`, which leaves it undecided, is saved as new by an import with no reviewer: one that may be one person with another record of the import. */
const isSavedAsNewWithNoReviewer: (reason: Reason) => boolean = $match({
  MatchCertain: () => false,
  MatchNotCertain: () => false,
  SamePersonMayBeExisting: () => true,
  AskedWhetherSamePerson: () => true,
  NamesNoPatient: () => false,
  NoMatch: () => false,
})

export {
  AskedWhetherSamePerson,
  blocksImportWithNoReviewer,
  isAskedOfReviewer,
  isLeftToReviewer,
  isSavedAsNewWithNoReviewer,
  make,
  matchesOf,
  NamesNoPatient,
  NoMatch,
  reasonForMatches,
  SamePersonMayBeExisting,
}
export type { AskedOfReviewerReason, MatchCertain, MatchNotCertain, MergeChanges, Reason, Type }
