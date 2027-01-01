import type { PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'

import * as RecordText from '../../wording/record-text.ts'
import { recordFromFileOf } from '../../wording/row-text.ts'

/** The review the card names its records from. */
type ReviewForNames = Pick<Review, 'readAt' | 'fileSets'>

/**
 * How the card names one of `entries`, the records it lists, beside another:
 * by its file alone, "lab.har", or, when two of them are from one file, by
 * its name too, "Tyra Banks from lab.har".
 */
const nameOnCardAmong = (
  review: ReviewForNames,
  entries: readonly PlanEntry.Type[]
): ((entry: PlanEntry.Type) => string) => {
  const isEachFromAnotherFile =
    new Set(entries.map((entry) => RecordText.fileTitleOf(review, entry))).size === entries.length
  return (entry) =>
    isEachFromAnotherFile
      ? RecordText.fileTitleOf(review, entry)
      : recordFromFileOf(review.readAt, review, entry)
}

export { nameOnCardAmong }
export type { ReviewForNames }
