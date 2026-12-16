/**
 * Use rows memo: what the plan page made of each record of the batch under
 * review, kept across the reviewer's choices.
 *
 * @packageDocumentation
 */
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import * as RowsMemo from './rows-memo.ts'

/** The rows memo of the batch read at `review`'s `readAt` (`RowsMemo.emptyWithReadAt`), the same one for every review of it. */
const useRowsMemo = ({ readAt }: Review): RowsMemo.Type =>
  useMemo(() => RowsMemo.emptyWithReadAt(readAt), [readAt])

export { useRowsMemo }
