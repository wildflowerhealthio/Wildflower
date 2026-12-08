/**
 * Why a record is suggested what it is, as the page says it: a row's reason
 * tag, the last line of the row of a record decided automatically; what a
 * card's meta line counts for a record that needs a decision; and either,
 * as a record's sheet says it under its suggested option.
 *
 * @packageDocumentation
 */
import {
  type Difference,
  MatchedRecord,
  PlanEntry,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type PlanResolution, type PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { Match } from 'effect'

import * as MergeDifferences from './merge-differences.ts'
import * as RecordText from './record-text.ts'
import {
  DecisionMatches,
  decisionMetaLine,
  IDENTIFIER_MATCH_ADDS_TAG,
  identifierMatchTag,
  NO_MATCH_TAG,
  NOT_REFERENCED_TAG,
} from './wording/plan-text.ts'

/**
 * The reason of a record decided automatically: any suggestion's reason but
 * the two a record is listed under Needs a decision for
 * (`Suggestion.needsDecision`), which get a card, never a row.
 */
type DecidedReason = Exclude<
  Suggestion.Reason,
  { readonly _tag: 'SeveralIdentifierMatches' | 'NameMatchReferenced' }
>

/**
 * Whether `reason` is one a record decided automatically has: not listed
 * under Needs a decision, as `Suggestion.needsDecision` alone decides.
 */
const isDecided = (reason: Suggestion.Reason): reason is DecidedReason =>
  !Suggestion.needsDecision(reason)

/**
 * The plan entry of a record decided automatically: one suggested for a
 * {@link DecidedReason}, which a row reads off it.
 */
type DecidedEntry = PlanEntry.Type & {
  readonly suggestion: { readonly reason: DecidedReason }
}

/** Whether `entry` is of a record decided automatically ({@link isDecided} of its suggestion's reason). */
const isDecidedEntry = (entry: PlanEntry.Type): entry is DecidedEntry =>
  isDecided(entry.suggestion.reason)

/**
 * The tag of a record suggested for `reason`: "Identifier match · same as
 * existing", "Identifier match · 2 fields differ", or, when no field differs
 * but the record is counted an `Update` (it adds an identifier or a link),
 * "Identifier match · adds an identifier or a link"; "New · no match"; or
 * "New · not referenced".
 *
 * @param reason - The suggestion's reason
 * @param suggestedDifferences - What merging into the existing record the
 *   suggestion merges into would change
 * @param label - How the plan counts the record now
 *
 * @remarks
 * The reason and the differences are the suggestion's: a choice the reviewer
 * makes does not change them, since the row's Changed chip says that.
 */
const reasonTagOf = (
  reason: DecidedReason,
  suggestedDifferences: readonly Difference.Type[],
  label: PlanResolution.Label
): string =>
  Match.value(reason).pipe(
    Match.tagsExhaustive({
      OneIdentifierMatch: () =>
        suggestedDifferences.length === 0 && label === 'Update'
          ? IDENTIFIER_MATCH_ADDS_TAG
          : identifierMatchTag(suggestedDifferences.length),
      NoMatch: () => NO_MATCH_TAG,
      NameMatchNotReferenced: () => NOT_REFERENCED_TAG,
    })
  )

/**
 * Why `entry` needs a decision, counted for its card's meta line: the
 * existing records that carry its identifier
 * (`MatchedRecord.serverCopiesOf`) when several do, else the search's
 * candidates and the identity fields none of `possibleMerges` differs on.
 */
const decisionMatchesOf = (
  entry: PlanEntry.Type,
  possibleMerges: readonly PossibleMerge[]
): DecisionMatches =>
  Match.value(entry.suggestion.reason).pipe(
    Match.tag('SeveralIdentifierMatches', () =>
      DecisionMatches.IdentifierMatches({
        count: MatchedRecord.serverCopiesOf(entry).length,
      })
    ),
    Match.orElse(() =>
      DecisionMatches.NameMatches({
        count: entry.candidates.length,
        sameFields: MergeDifferences.sameIdentityFieldsOf(
          RecordText.statedIdentityFieldsOf(PlanEntry.reviewedResourceOf(entry)),
          possibleMerges
        ),
      })
    )
  )

/** What {@link suggestionReasonOf} reads of a record. */
interface SuggestedRecord {
  readonly entry: PlanEntry.Type
  /** The existing records it could merge into. */
  readonly possibleMerges: readonly PossibleMerge[]
  /** What merging into the existing record its suggestion merges into would change. */
  readonly suggestedDifferences: readonly Difference.Type[]
  /** How the plan counts it now. */
  readonly label: PlanResolution.Label
  /** How many records of the import reference it. */
  readonly referrers: number
}

/**
 * Why a record is suggested what it is, in one line: its row's tag
 * ({@link reasonTagOf}) for a record decided automatically, and what its
 * card's meta line counts (`decisionMetaLine`, never "Not selected") for
 * one that needs a decision.
 */
const suggestionReasonOf = ({
  entry,
  possibleMerges,
  suggestedDifferences,
  label,
  referrers,
}: SuggestedRecord): string => {
  const { reason } = entry.suggestion
  return isDecided(reason)
    ? reasonTagOf(reason, suggestedDifferences, label)
    : decisionMetaLine({
        isOpen: false,
        matches: decisionMatchesOf(entry, possibleMerges),
        referrers,
      })
}

export { decisionMatchesOf, isDecided, isDecidedEntry, reasonTagOf, suggestionReasonOf }
export type { DecidedEntry, DecidedReason }
