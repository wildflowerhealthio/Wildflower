/**
 * Use referenced records: every record of a review's resolution, titled
 * once, which the automatic-choice records' rows and a record's sheet both read
 * a record's title and the records its references name off.
 *
 * @packageDocumentation
 */
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import { type ReferencedRecords, referencedRecordsOf } from './wording/row-text.ts'

/** Every record of `review`'s resolution, titled once at the instant it was read (`referencedRecordsOf`). */
const useReferencedRecords = ({ readAt, resolution }: Review): ReferencedRecords =>
  useMemo(() => referencedRecordsOf(readAt, resolution), [readAt, resolution])

export { useReferencedRecords }
