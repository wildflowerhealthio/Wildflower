import { RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { createRef, type JSX } from 'react'

import { usePlanPageMemo } from '../use-plan-page-memo.ts'
import { useReferencedRecords } from '../use-referenced-records.ts'
import { AutomaticChoiceRecords } from './automatic-choice-records.tsx'

/** The automatic-choice records as the page shows them for `review`: through the batch's plan page memo, which a render again keeps. */
const AutomaticChoiceRecordsAsOnPage = ({ review }: { readonly review: Review }): JSX.Element => {
  const planPageMemo = usePlanPageMemo(review)
  const referencedRecords = useReferencedRecords(planPageMemo, review)
  return (
    <AutomaticChoiceRecords
      review={review}
      planPageMemo={planPageMemo}
      referencedRecords={referencedRecords}
      requestedSettings={RequestedSettings.empty}
      headingRef={createRef()}
    />
  )
}

export { AutomaticChoiceRecordsAsOnPage }
