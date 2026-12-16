/**
 * Use automatic-choice records: the sections of the automatic-choice records and how
 * many records they hold, read once per review.
 *
 * @packageDocumentation
 */
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import type * as RowsMemo from '../rows-memo.ts'
import type { ReferencedRecords } from '../wording/row-text.ts'
import * as AutomaticChoiceSections from './automatic-choice-sections.ts'

/** What {@link useAutomaticChoiceRecords} gives the automatic-choice records. */
interface AutomaticChoiceRecords {
  /** The people, then one section per file set (`AutomaticChoiceSections.sectionsFromReview`). */
  readonly sections: AutomaticChoiceSections.Sections
  /** How many records the sections hold. */
  readonly recordCount: number
}

/** The sections of `review`'s automatic-choice records, each record titled as `referencedRecords` titles it and its row as `rowsMemo` holds it, and how many records they hold. */
const useAutomaticChoiceRecords = (
  rowsMemo: RowsMemo.Type,
  review: Review,
  referencedRecords: ReferencedRecords
): AutomaticChoiceRecords =>
  useMemo(() => {
    const sections = AutomaticChoiceSections.sectionsFromReview(rowsMemo, review, referencedRecords)
    return { sections, recordCount: AutomaticChoiceSections.recordCountOf(sections) }
  }, [rowsMemo, review, referencedRecords])

export { useAutomaticChoiceRecords }
