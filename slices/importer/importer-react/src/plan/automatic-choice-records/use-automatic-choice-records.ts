/**
 * Use automatic-choice records: the sections of the automatic-choice records and how
 * many records they hold, read once per review.
 *
 * @packageDocumentation
 */
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import type { ReferencedRecords } from '../wording/row-text.ts'
import * as AutomaticChoiceSections from './automatic-choice-sections.ts'

/** What {@link useAutomaticChoiceRecords} gives the automatic-choice records. */
interface AutomaticChoiceRecords {
  /** The people's section, then one per file set (`AutomaticChoiceSections.sectionsFromReview`); none when there is no record to list and no file set to show. */
  readonly sections: readonly AutomaticChoiceSections.Section[]
  /** How many records the sections hold. */
  readonly recordCount: number
}

/** The sections of `review`'s automatic-choice records, each record titled as `referencedRecords` titles it, and how many records they hold. */
const useAutomaticChoiceRecords = (
  review: Review,
  referencedRecords: ReferencedRecords
): AutomaticChoiceRecords =>
  useMemo(() => {
    const sections = AutomaticChoiceSections.sectionsFromReview(review, referencedRecords)
    return { sections, recordCount: AutomaticChoiceSections.recordCountOf(sections) }
  }, [review, referencedRecords])

export { useAutomaticChoiceRecords }
