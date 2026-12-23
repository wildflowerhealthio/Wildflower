/**
 * Why a record is suggested what it is, as the page says it: a row's reason
 * tag, the last line of the row of a record decided automatically; what a
 * card's meta line says for a record that needs a decision; and either,
 * as a record's sheet says it under its suggested option.
 *
 * @packageDocumentation
 */
import {
  IncomingResource,
  RecordWithCandidates,
  type PlanEntry,
  Suggestion,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { type PossibleMerge, type RecordReview } from '@wildflowerhealthio/importer-core/review'
import { Match, Option } from 'effect'

import * as MergeDifferences from '../merge-differences.ts'
import {
  DecisionReason,
  decisionMetaLine,
  IDENTITY_MATCH_ADDS_TAG,
  identityMatchTag,
  NO_MATCH_TAG,
  SHARED_IDENTIFIER_TAG,
} from './plan-text.ts'
import * as RecordText from './record-text.ts'

/**
 * The reason of a record decided automatically: any suggestion's reason but
 * those a record is listed under Needs a decision for
 * (`Suggestion.isAskedOfReviewer`), which get a card, never a row.
 */
type DecidedAutomaticallyReason = Exclude<
  Suggestion.Reason,
  {
    readonly _tag:
      | 'SeveralIdentityMatches'
      | 'IdentityMatchOfAnotherPerson'
      | 'NamesNoPatient'
      | 'NameMatch'
  }
>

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
  reason._tag === 'OneIdentityMatch' &&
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
 * match · adds an identifier"; "Identifier match · another imported record";
 * or "New · no match".
 *
 * @remarks
 * The tag is the suggestion's: it reads what the suggested merge changes as
 * the reason holds it, found as the plan was made, so a choice or an edit
 * the reviewer makes does not change it. The row's Changed chip says that.
 */
const reasonTagOf = (reason: DecidedAutomaticallyReason): string =>
  Match.value(reason).pipe(
    Match.tagsExhaustive({
      OneIdentityMatch: ({ differences, identifiersAdded }) =>
        differences.length === 0 && identifiersAdded.length > 0
          ? IDENTITY_MATCH_ADDS_TAG
          : identityMatchTag(differences.length),
      NoMatch: () => NO_MATCH_TAG,
      SharesIdentifierWithIncomingRecord: () => SHARED_IDENTIFIER_TAG,
    })
  )

/**
 * Why `entry` needs a decision, for its card's meta line: how many identity
 * matches it has (`RecordWithCandidates.identityMatchesOf`) when there are
 * several; that its one is about another person, and what tells them
 * apart; that it names no patient; or, when it matches by name, how many
 * records it matches and the identity fields none of `possibleMerges`
 * differs on, or that none of them is being added yet.
 */
const decisionReasonOf = (
  entry: AskedEntry,
  possibleMerges: readonly PossibleMerge[]
): DecisionReason =>
  Match.value(entry.suggestion.reason).pipe(
    Match.tagsExhaustive({
      SeveralIdentityMatches: () =>
        DecisionReason.IdentityMatches({
          count: RecordWithCandidates.identityMatchesOf(entry).length,
        }),
      IdentityMatchOfAnotherPerson: () =>
        DecisionReason.IdentityMatchOfAnotherPerson({
          toldBy: IncomingResource.resourceTypeOf(entry) === 'Patient' ? 'birth date' : 'patient',
        }),
      NamesNoPatient: () => DecisionReason.NoPatientNamed(),
      NameMatch: () => {
        const count = possibleMerges.filter(MergeDifferences.isMatched).length
        return count === 0
          ? DecisionReason.MatchesNotAdded()
          : DecisionReason.NameMatches({
              count,
              sameFields: MergeDifferences.sameIdentityFieldsOf(
                RecordText.statedIdentityFieldsOf(RecordReviewed.reviewedResourceOf(entry)),
                possibleMerges
              ),
            })
      },
    })
  )

/**
 * Why a record is suggested what it is, in one line, from what the review
 * says of it (`recordReviewOf`): its row's tag ({@link reasonTagOf}) for a
 * record decided automatically, and what its card's meta line says
 * (`decisionMetaLine`, never "Not selected") for one that needs a decision.
 */
const suggestionReasonOf = ({ entry, possibleMerges, referrers }: RecordReview): string =>
  Match.value(entry).pipe(
    Match.when(isDecidedEntry, (decided) => reasonTagOf(decided.suggestion.reason)),
    Match.when(isAskedEntry, (asked) =>
      decisionMetaLine({
        isOpen: false,
        mergedInto: Option.none(),
        reason: decisionReasonOf(asked, possibleMerges),
        referrers,
      })
    ),
    Match.orElseAbsurd
  )

export {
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
