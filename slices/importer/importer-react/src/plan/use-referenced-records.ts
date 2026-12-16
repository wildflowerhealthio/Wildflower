/**
 * Use referenced records: every record of a review's resolution, titled
 * once, which the automatic-choice records' rows and a record's sheet both read
 * a record's title and the records its references name off.
 *
 * @packageDocumentation
 */
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import * as PlanPageMemo from './plan-page-memo.ts'
import type { ReferencedRecords } from './wording/row-text.ts'

/** Every record of `review`'s resolution, each as `planPageMemo` holds it (`PlanPageMemo.referencedRecordsOf`). */
const useReferencedRecords = (
  planPageMemo: PlanPageMemo.Type,
  { resolution }: Review
): ReferencedRecords =>
  useMemo(
    () => PlanPageMemo.referencedRecordsOf(planPageMemo, resolution),
    [planPageMemo, resolution]
  )

export { useReferencedRecords }
