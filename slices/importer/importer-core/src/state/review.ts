/**
 * A plan under review, and the review the page reads off it.
 *
 * @packageDocumentation
 */
import { type Data, type DateTime, Option } from 'effect'

import { countTotals } from '../pipeline/7-resolve/count-totals.ts'
import * as ImportWrite from '../pipeline/7-resolve/import-write.ts'
import type * as PlanResolution from '../pipeline/7-resolve/plan-resolution.ts'
import type * as PlanTotals from '../pipeline/7-resolve/plan-totals.ts'
import { resolvePlan } from '../pipeline/7-resolve/resolve-plan.ts'
import type * as ImportPlan from '../pipeline/plan/import-plan.ts'
import { type PossibleMerges, possibleMergesOf } from '../pipeline/plan/possible-merges.ts'
import type { BatchCopies } from '../read/read-batch-copies.ts'
import type { FormatSettings } from '../registry.ts'

/**
 * What a review is read from: the batch as read, the settings it was read
 * under, when it was read, and the plan.
 */
interface PlanUnderReview {
  readonly batchCopies: BatchCopies
  /** Every format's settings, as its files were read under them. */
  readonly settings: FormatSettings
  /**
   * When the files were first read. A person's name in use is judged at
   * this instant, so the page names a person the same way after a read
   * again.
   */
  readonly readAt: DateTime.Utc
  readonly plan: ImportPlan.Type
}

/**
 * A plan under review with what the page reads off it: the plan's
 * resolution, the resolution's totals and write, and the possible merges
 * the cards and rows show.
 *
 * @remarks
 * Only {@link reviewOf} builds one, so these are always those of `plan`.
 */
interface Review extends PlanUnderReview {
  readonly resolution: PlanResolution.Type
  readonly totals: PlanTotals.Type
  readonly write: ImportWrite.Type
  /** The possible merges of each entry of the plan that has an existing record. */
  readonly possibleMerges: PossibleMerges
}

/**
 * The review of `planUnderReview`. It resolves the plan at `readAt`
 * (`resolvePlan`), counts the totals, builds the write (`ImportWrite.of`)
 * and finds the possible merges (`possibleMergesOf`).
 *
 * @remarks
 * A pure function with no cache: each call resolves the plan again. The
 * page memoises it on the plan under review.
 */
const reviewOf = ({ batchCopies, settings, readAt, plan }: PlanUnderReview): Review => {
  const resolution = resolvePlan(readAt, plan)
  return {
    batchCopies,
    settings,
    readAt,
    plan,
    resolution,
    totals: countTotals(resolution),
    write: ImportWrite.of(resolution),
    possibleMerges: possibleMergesOf(plan),
  }
}

/** A write ready to send: every record decided. */
type ReadyWrite = Data.TaggedEnum.Value<ImportWrite.Type, 'Ready'>

/**
 * `review`'s write when it is ready and writes something: what Import
 * sends. `None` while a record is undecided or nothing is to import.
 */
const writeToSendOf = ({ write }: Review): Option.Option<ReadyWrite> =>
  write._tag === 'Ready' && !ImportWrite.isNothingToImport(write)
    ? Option.some(write)
    : Option.none()

export { reviewOf, writeToSendOf }
export type { PlanUnderReview, Review }
