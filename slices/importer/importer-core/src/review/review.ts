/**
 * The review of a planned batch: what the page reads off it from
 * Reviewing to Done, and what Import writes. Building one runs Resolve.
 *
 * @packageDocumentation
 */
import { type Data, Option } from 'effect'

import type { ImportPlan, PlannedBatch } from '../domain/index.ts'
import { type PossibleMerges, possibleMergesOf } from './possible-merges.ts'
import { countTotals } from './resolve/count-totals.ts'
import * as ImportWrite from './resolve/import-write.ts'
import type * as PlanResolution from './resolve/plan-resolution.ts'
import type * as PlanTotals from './resolve/plan-totals.ts'
import * as ResolutionMemo from './resolve/resolution-memo.ts'
import { resolvePlanAgainThrough, resolvePlanThrough } from './resolve/resolve-plan.ts'

/**
 * A planned batch with what the page reads off it: the plan's resolution,
 * the resolution's totals and write, and the possible merges the cards and
 * rows show. Beside them, the resolution memo the plan was resolved
 * through.
 *
 * @remarks
 * {@link reviewOf} builds one from a planned batch, and its resolution,
 * totals, write and possible merges are those of that batch's plan.
 *
 * The resolution memo is made with the review of a planned batch as read
 * ({@link reviewOf}), and every review made from that one with another
 * plan ({@link reviewWithPlan}) shares it, as every copy of a plan shares
 * its memos. So after a choice, a record nothing the choice
 * changes is resolved as the same object as before
 * (`PlanResolution.ResolvedRecord`). Beside its plan's differences memo
 * and contributions memo, it is the one mutable value a review holds
 * (`ResolutionMemo.Type`).
 */
interface Review extends PlannedBatch {
  readonly resolution: PlanResolution.Type
  readonly totals: PlanTotals.Type
  readonly write: ImportWrite.Type
  /** The possible merges of each entry of the plan that has an existing record. */
  readonly possibleMerges: PossibleMerges
  readonly resolutionMemo: ResolutionMemo.Type
}

/**
 * The review of `plannedBatch` with `resolution`, its plan's resolution
 * through `resolutionMemo`. It counts the totals, builds the write
 * (`ImportWrite.of`) and finds the possible merges (`possibleMergesOf`).
 */
const reviewWithResolution = (
  resolutionMemo: ResolutionMemo.Type,
  { fileSets, unreadableFiles, unrecognizedFiles, duplicateFiles, readAt, plan }: PlannedBatch,
  resolution: PlanResolution.Type
): Review => ({
  fileSets,
  unreadableFiles,
  unrecognizedFiles,
  duplicateFiles,
  readAt,
  plan,
  resolution,
  totals: countTotals(resolution),
  write: ImportWrite.of(resolution),
  possibleMerges: possibleMergesOf(plan),
  resolutionMemo,
})

/**
 * The review of `plannedBatch`: its plan resolved at `readAt` through a new
 * resolution memo (`ResolutionMemo.of`), the totals counted, the write
 * built and the possible merges found.
 *
 * @remarks
 * For a planned batch as read. A review of the same batch with another
 * plan is {@link reviewWithPlan}.
 */
const reviewOf = (plannedBatch: PlannedBatch): Review => {
  const resolutionMemo = ResolutionMemo.of(plannedBatch.readAt, plannedBatch.plan)
  return reviewWithResolution(
    resolutionMemo,
    plannedBatch,
    resolvePlanThrough(resolutionMemo, plannedBatch.plan)
  )
}

/**
 * The review of `review`'s batch with `plan` in place of its plan, resolved
 * through `review`'s resolution memo.
 *
 * @param review - The review of the batch
 * @param plan - `review`'s plan with other choices or edits
 *   (`ImportPlan.choose`, `reset`, `setEdit`)
 * @returns The same review as {@link reviewOf} gives of the batch with
 *   `plan`, where each record nothing in `plan` changes for is resolved as
 *   the object it was in `review`, and the resolution is `review`'s own
 *   when every record is (`resolvePlanAgainThrough`)
 */
const reviewWithPlan = (review: Review, plan: ImportPlan.Type): Review =>
  reviewWithResolution(
    review.resolutionMemo,
    {
      fileSets: review.fileSets,
      unreadableFiles: review.unreadableFiles,
      unrecognizedFiles: review.unrecognizedFiles,
      duplicateFiles: review.duplicateFiles,
      readAt: review.readAt,
      plan,
    },
    resolvePlanAgainThrough(review.resolutionMemo, review.resolution, plan)
  )

/** A write ready to send: every record decided. */
type ReadyWrite = Data.TaggedEnum.Value<ImportWrite.Type, 'Ready'>

/**
 * `review`'s write when it is ready and writes something: what Import
 * sends. `None` while a record is undecided or nothing is to write.
 */
const writeToSendOf = ({ write }: Review): Option.Option<ReadyWrite> =>
  write._tag === 'Ready' && !ImportWrite.isNothingToWrite(write)
    ? Option.some(write)
    : Option.none()

export { reviewOf, reviewWithPlan, writeToSendOf }
export type { Review }
