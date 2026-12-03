/**
 * A planned batch: the batch as read, and its plan.
 *
 * @packageDocumentation
 */
import type { DateTime } from 'effect'

import type { FormatSettings } from '../../formats/index.ts'
import type { BatchCopies } from '../batch/batch-copies.ts'
import type * as ImportPlan from './import-plan.ts'

/** A batch as read: its copies, the settings it was read under, and when it was first read. */
interface BatchAsRead {
  readonly batchCopies: BatchCopies
  /** Every format's settings, as its files were read under them. */
  readonly settings: FormatSettings
  /**
   * When the files were first read. A person's name in use is judged at
   * this instant, so the page names a person the same way after a read
   * again.
   */
  readonly readAt: DateTime.Utc
}

/**
 * A batch as read, and its plan. Each choice of the reviewer gives a new
 * one. From Reviewing to Done, the import holds it in the review the
 * Review machine makes of it.
 */
interface PlannedBatch extends BatchAsRead {
  readonly plan: ImportPlan.Type
}

export type { BatchAsRead, PlannedBatch }
