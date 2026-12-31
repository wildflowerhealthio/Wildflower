import type { PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr } from 'effect'
import type { JSX } from 'react'

import * as CombinedRecordText from '../wording/combined-record-text.ts'
import { differentEntitiesWarning } from '../wording/plan-text.ts'
import type { DifferentEntitiesTicked } from './different-entities-ticked.ts'

/**
 * The warning that pairs of ticked records say they are different entities
 * (`differentEntitiesWarning`), each named as a sentence names it. It
 * warns; the records can still be combined.
 */
const DifferentEntitiesNotice = ({
  review,
  differentEntities,
}: {
  readonly review: Pick<Review, 'readAt' | 'fileSets'>
  readonly differentEntities: DifferentEntitiesTicked
}): JSX.Element => {
  const named = (entry: PlanEntry.Type): string =>
    CombinedRecordText.recordFromFileOf(review.readAt, review, entry)
  return (
    <Notice tone="warning">
      {differentEntitiesWarning(
        Arr.map(differentEntities, ({ record, other, evidence }) => ({
          record: named(record),
          other: named(other),
          evidence,
        }))
      )}
    </Notice>
  )
}

export { DifferentEntitiesNotice }
