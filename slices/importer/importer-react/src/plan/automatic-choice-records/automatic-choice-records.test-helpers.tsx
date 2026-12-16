import { RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { createRef, type JSX } from 'react'

import { useReferencedRecords } from '../use-referenced-records.ts'
import { useRowsMemo } from '../use-rows-memo.ts'
import { AutomaticChoiceRecords } from './automatic-choice-records.tsx'

/** The automatic-choice records as the page shows them for `review`: through the batch's rows memo, which a render again keeps. */
const AutomaticChoiceRecordsAsOnPage = ({ review }: { readonly review: Review }): JSX.Element => {
  const rowsMemo = useRowsMemo(review)
  const referencedRecords = useReferencedRecords(rowsMemo, review)
  return (
    <AutomaticChoiceRecords
      review={review}
      rowsMemo={rowsMemo}
      referencedRecords={referencedRecords}
      requestedSettings={RequestedSettings.empty}
      headingRef={createRef()}
    />
  )
}

export { AutomaticChoiceRecordsAsOnPage }
