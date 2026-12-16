/**
 * Use plan page memo: what the plan page made of each record of the batch under
 * review, kept across the reviewer's choices.
 *
 * @packageDocumentation
 */
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import * as PlanPageMemo from './plan-page-memo.ts'

/** The plan page memo of the batch read at `review`'s `readAt` (`PlanPageMemo.emptyWithReadAt`), the same one for every review of it. */
const usePlanPageMemo = ({ readAt }: Review): PlanPageMemo.Type =>
  useMemo(() => PlanPageMemo.emptyWithReadAt(readAt), [readAt])

export { usePlanPageMemo }
