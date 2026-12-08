/**
 * Use record choice facts: what a record's sheet shows under **On import**
 * beside the record's entry: how many records reference it, the existing
 * records it could merge into, and why it is suggested what it is.
 *
 * @packageDocumentation
 */
import { RecordReferences } from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  type PossibleMerge,
  possibleMergesOfRecord,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import * as PlanSections from '../../plan-sections.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'

/** What **On import** shows of the record's choice, beside its entry. */
interface RecordChoiceFacts {
  /** How many records reference it (`RecordReferences.referrersOf`). */
  readonly referrers: number
  readonly possibleMerges: readonly PossibleMerge[]
  readonly suggestionReason: string
}

/** What **On import** shows of `resolved`'s record, read off `review`; it always shows. */
const recordChoiceFactsOf = (
  review: Pick<Review, 'plan' | 'possibleMerges'>,
  resolved: PlanResolution.ResolvedRecord
): RecordChoiceFacts => {
  const { entry, label } = resolved
  const { key } = entry.record
  const referrers = RecordReferences.referrersOf(review.plan.recordReferences, key).length
  const possibleMerges = possibleMergesOfRecord(review.possibleMerges, key)
  return {
    referrers,
    possibleMerges,
    suggestionReason: ReasonTag.suggestionReasonOf({
      entry,
      possibleMerges,
      suggestedDifferences: PlanSections.suggestedDifferencesOf(review.possibleMerges, entry),
      label,
      referrers,
    }),
  }
}

/** {@link recordChoiceFactsOf}, read again only when the review or the record change. */
const useRecordChoiceFacts = (
  review: Review,
  resolved: PlanResolution.ResolvedRecord
): RecordChoiceFacts => useMemo(() => recordChoiceFactsOf(review, resolved), [review, resolved])

export { recordChoiceFactsOf, useRecordChoiceFacts }
