/**
 * Use referenced records: every record of a review's resolution, titled
 * once, which the automatic-choice records' rows and a record's sheet both read
 * a record's title and the records its references name off.
 *
 * @packageDocumentation
 */
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import * as RowsMemo from './rows-memo.ts'
import type { ReferencedRecords } from './wording/row-text.ts'

/** Every record of `review`'s resolution, each as `rowsMemo` holds it (`RowsMemo.referencedRecordsOf`). */
const useReferencedRecords = (rowsMemo: RowsMemo.Type, { resolution }: Review): ReferencedRecords =>
  useMemo(() => RowsMemo.referencedRecordsOf(rowsMemo, resolution), [rowsMemo, resolution])

export { useReferencedRecords }
