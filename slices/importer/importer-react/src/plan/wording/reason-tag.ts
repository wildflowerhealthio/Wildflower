/**
 * Why a record is suggested what it is, as the page says it: a row's reason
 * tag, the last line of the row of a record decided automatically; what a
 * card's meta line says for a record that needs a decision; and either,
 * as a record's sheet says it under its suggested option.
 *
 * @packageDocumentation
 */
import { MatchBasis, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type BatchAsRead,
  type PlanEntry,
  RecordReviewed,
  SamePersonQuestion,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type PossibleMerge, type RecordReview } from '@wildflowerhealthio/importer-core/review'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, Match, Option } from 'effect'

import * as MergeDifferences from '../merge-differences.ts'
import { recordFromFileOf } from './combined-record-text.ts'
import {
  DecisionReason,
  decisionMetaLine,
  IDENTITY_MATCH_ADDS_TAG,
  identityMatchTag,
  NO_MATCH_TAG,
} from './plan-text.ts'
import * as RecordText from './record-text.ts'

/**
 * The reason of a record decided automatically: any suggestion's reason but
 * those a record is listed under Needs a decision for
 * (`Suggestion.isAskedOfReviewer`), which get a card, never a row.
 */
type DecidedAutomaticallyReason = Exclude<Suggestion.Reason, Suggestion.AskedOfReviewerReason>

/**
 * Whether `reason` is one a record decided automatically has: not listed
 * under Needs a decision, as `Suggestion.isAskedOfReviewer` alone decides.
 */
const isDecided = (reason: Suggestion.Reason): reason is DecidedAutomaticallyReason =>
  !Suggestion.isAskedOfReviewer(reason)

/**
 * The plan entry of a record decided automatically: one suggested for a
 * {@link DecidedAutomaticallyReason}, which a row reads off it.
 */
type DecidedEntry = PlanEntry.Type & {
  readonly suggestion: { readonly reason: DecidedAutomaticallyReason }
}

/** Whether `entry` is of a record decided automatically ({@link isDecided} of its suggestion's reason). */
const isDecidedEntry = (entry: PlanEntry.Type): entry is DecidedEntry =>
  isDecided(entry.suggestion.reason)

/**
 * Whether `reason` is one identity match whose suggested merge changes
 * nothing of the existing record, as the reason holds it: no field differs
 * and no identifier is added. Its tag says "same as existing".
 */
const isSameAsExisting = (reason: Suggestion.Reason): boolean =>
  reason._tag === 'MatchCertain' &&
  reason.differences.length === 0 &&
  reason.identifiersAdded.length === 0

/**
 * The reason of a record that needs a decision: one of those a record is
 * listed under Needs a decision for, the complement of {@link DecidedAutomaticallyReason}.
 */
type AskedReason = Exclude<Suggestion.Reason, DecidedAutomaticallyReason>

/**
 * The plan entry of a record that needs a decision: one suggested for an
 * {@link AskedReason}, which its card says.
 */
type AskedEntry = PlanEntry.Type & {
  readonly suggestion: { readonly reason: AskedReason }
}

/** Whether `entry` is of a record that needs a decision (`Suggestion.isAskedOfReviewer` of its suggestion's reason). */
const isAskedEntry = (entry: PlanEntry.Type): entry is AskedEntry =>
  Suggestion.isAskedOfReviewer(entry.suggestion.reason)

/** What the review says of a record that needs a decision: a record review of an {@link AskedEntry}, which its card shows. */
type AskedRecordReview = RecordReview & { readonly entry: AskedEntry }

/** Whether `recordReview` is of a record that needs a decision ({@link isAskedEntry} of its entry). */
const isAskedRecordReview = (recordReview: RecordReview): recordReview is AskedRecordReview =>
  isAskedEntry(recordReview.entry)

/**
 * The tag of a record suggested for `reason`: "Identifier match · same as
 * existing", "Identifier match · 2 fields differ", or, when no field differs
 * but the merge adds an identifier the existing record lacks, "Identifier
 * match · adds an identifier"; or "New · no match".
 *
 * @remarks
 * The tag is the suggestion's: it reads what the suggested merge changes as
 * the reason holds it, found as the plan was made, so a choice or an edit
 * the reviewer makes does not change it. The row's Changed chip says that.
 */
const reasonTagOf = (reason: DecidedAutomaticallyReason): string =>
  Match.value(reason).pipe(
    Match.tagsExhaustive({
      MatchCertain: ({ differences, identifiersAdded }) =>
        differences.length === 0 && identifiersAdded.length > 0
          ? IDENTITY_MATCH_ADDS_TAG
          : identityMatchTag(differences.length),
      NoMatch: () => NO_MATCH_TAG,
    })
  )

/**
 * Why `entry`, which has `matches` and none certain, needs a decision,
 * worded by what they are matches on (a `MatchNotCertain` reason's
 * `matches`):
 *
 * - none answers to an identifier of it: how many match it by name, and the
 *   identity fields none of `possibleMerges` differs on;
 * - one does: the evidence that it is another entity's
 *   (`MatchBasis.evidenceOfDifferentEntitiesOf`), or, with none, that its
 *   patient is not certainly the record's, the one other way the only
 *   stored record that answers to an identifier is not certain
 *   (`MatchBasis.gradeOf`);
 * - several do: how many.
 *
 * Beside a match that answers to an identifier, it also says how many match
 * the record by name only: a person whose every identity match was born
 * another day, or has a name at odds with hers, is looked for by name too, and her own record may be among
 * those.
 */
const matchNotCertainReasonOf = (
  entry: AskedEntry,
  matches: readonly ResourceMatch.Type[],
  possibleMerges: readonly PossibleMerge[]
): DecisionReason => {
  const basesByIdentifier = matches.map(({ basis }) => basis).filter(MatchBasis.$is('ByIdentifier'))
  if (basesByIdentifier.length === 0) {
    return DecisionReason.NameMatches({
      count: matches.length,
      sameFields: MergeDifferences.sameIdentityFieldsOf(
        RecordText.statedIdentityFieldsOf(RecordReviewed.reviewedResourceOf(entry)),
        possibleMerges
      ),
    })
  }
  const matchesByNameOnly = matches.length - basesByIdentifier.length
  return onlyElement(basesByIdentifier).pipe(
    Option.match({
      onNone: () =>
        DecisionReason.IdentityMatches({ count: basesByIdentifier.length, matchesByNameOnly }),
      onSome: (basis) =>
        Option.match(MatchBasis.evidenceOfDifferentEntitiesOf(basis), {
          onSome: (evidence) =>
            DecisionReason.IdentityMatchOfDifferentEntity({ evidence, matchesByNameOnly }),
          onNone: () => DecisionReason.IdentityMatchOfPatientNotCertain(),
        }),
    })
  )
}

/**
 * The records combined into the one `recordReview` is of that the server may
 * hold (`SamePersonQuestion.hasUncertainServerMatch`), each as a sentence
 * names it, read at `now` off `batch`'s file sets: why which server record
 * they all are is asked of the record they are combined into.
 */
const combinedMayBeOnServerOf = (
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  { otherConstituents }: Pick<RecordReview, 'otherConstituents'>
): readonly string[] =>
  otherConstituents
    .filter(SamePersonQuestion.hasUncertainServerMatch)
    .map((entry) => recordFromFileOf(now, batch, entry))

/**
 * Why `entry` needs a decision, for its card's meta line: what its matches
 * say ({@link matchNotCertainReasonOf}), how many other imported records it
 * may be one person with, or, once records are combined into it, that the
 * server may hold `combinedMayBeOnServer` of them
 * ({@link combinedMayBeOnServerOf}); or that it names no patient.
 */
const decisionReasonOf = (
  entry: AskedEntry,
  possibleMerges: readonly PossibleMerge[],
  combinedMayBeOnServer: readonly string[]
): DecisionReason =>
  Match.value(entry.suggestion.reason).pipe(
    Match.tagsExhaustive({
      MatchNotCertain: ({ matches }) => matchNotCertainReasonOf(entry, matches, possibleMerges),
      MatchesIncomingRecords: ({ matchesWithIncomingRecords }) =>
        Arr.match(combinedMayBeOnServer, {
          onEmpty: () =>
            DecisionReason.MatchesIncomingRecords({ count: matchesWithIncomingRecords.length }),
          onNonEmpty: (records) => DecisionReason.CombinedMayBeOnServer({ records }),
        }),
      NamesNoPatient: () => DecisionReason.NoPatientNamed(),
    })
  )

/**
 * Why a record is suggested what it is, in one line, from what the review
 * says of it (`recordReviewOf`): its row's tag ({@link reasonTagOf}) for a
 * record decided automatically, and what its card's meta line says
 * (`decisionMetaLine`, never "Not selected") for one that needs a decision,
 * the records it names read at `now` off `batch`'s file sets.
 */
const suggestionReasonOf = (
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  recordReview: RecordReview
): string =>
  Match.value(recordReview.entry).pipe(
    Match.when(isDecidedEntry, (decided) => reasonTagOf(decided.suggestion.reason)),
    Match.when(isAskedEntry, (asked) =>
      decisionMetaLine({
        isOpen: false,
        reason: decisionReasonOf(
          asked,
          recordReview.possibleMerges,
          combinedMayBeOnServerOf(now, batch, recordReview)
        ),
        referrers: recordReview.referrers,
      })
    ),
    Match.orElseAbsurd
  )

export {
  combinedMayBeOnServerOf,
  decisionReasonOf,
  isAskedEntry,
  isAskedRecordReview,
  isDecided,
  isDecidedEntry,
  isSameAsExisting,
  reasonTagOf,
  suggestionReasonOf,
}
export type { AskedEntry, AskedReason, AskedRecordReview, DecidedEntry, DecidedAutomaticallyReason }
