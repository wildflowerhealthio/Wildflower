/**
 * A plan under review, and everything the page reads off it.
 *
 * @packageDocumentation
 */
import { type Data, type DateTime, Option } from 'effect'

import { countTotals } from '../pipeline/7-resolve/count-totals.ts'
import * as ImportWrite from '../pipeline/7-resolve/import-write.ts'
import type * as PlanResolution from '../pipeline/7-resolve/plan-resolution.ts'
import type * as PlanTotals from '../pipeline/7-resolve/plan-totals.ts'
import { resolvePlan } from '../pipeline/7-resolve/resolve-plan.ts'
import { type PossibleMerges, possibleMergesOf } from '../pipeline/plan/differences-in-plan.ts'
import type * as ImportPlan from '../pipeline/plan/import-plan.ts'
import type { BatchCopies } from '../read/read-batch-copies.ts'
import type { FormatSettings } from '../registry.ts'

/**
 * A plan under review: the picked files as read and the settings they were
 * read under, the plan of their records (who references each record among
 * them), its resolution with the resolution's totals and write, the
 * possible merges the cards and rows show, and the instant the files were read
 * at.
 *
 * @remarks
 * `resolution`, `totals`, `write` and `possibleMerges` are always those of
 * `plan`: a review is only built by {@link reviewOfPlan}, which resolves the plan
 * and derives the rest.
 */
interface Review {
  readonly batchCopies: BatchCopies
  /** Every format's settings, as its files were read under them. */
  readonly settings: FormatSettings
  readonly plan: ImportPlan.Type
  readonly resolution: PlanResolution.Type
  readonly totals: PlanTotals.Type
  readonly write: ImportWrite.Type
  /** What merging each record that has an existing record into each of its existing records would change. */
  readonly possibleMerges: PossibleMerges
  /**
   * When the files were first read: the instant a person's name in use is
   * judged at, so the page names a person the same way however often the
   * plan is resolved or read again.
   */
  readonly readAt: DateTime.Utc
}

/** What a review is built from: the plan, beside what it was read from. */
type PlanUnderReview = Pick<Review, 'batchCopies' | 'settings' | 'plan' | 'readAt'>

/** Every review built, by the plan under review it was built from. */
const reviews = new WeakMap<PlanUnderReview, Review>()

/**
 * The review of `planUnderReview`: its plan resolved at the instant its
 * files were read (`readAt`), with its totals, its write and its possible
 * merges; the same object each time for the same plan under review.
 */
const reviewOfPlan = (planUnderReview: PlanUnderReview): Review => {
  const built = reviews.get(planUnderReview)
  if (built !== undefined) return built
  const resolution = resolvePlan(planUnderReview.plan, planUnderReview.readAt)
  const review: Review = {
    ...planUnderReview,
    resolution,
    totals: countTotals(resolution),
    write: ImportWrite.of(resolution),
    possibleMerges: possibleMergesOf(planUnderReview.plan),
  }
  reviews.set(planUnderReview, review)
  return review
}

/** `planUnderReview` with its plan revised by `revisePlan`, read from the same files under the same settings. */
const revisedWith = (
  planUnderReview: PlanUnderReview,
  revisePlan: (plan: ImportPlan.Type) => ImportPlan.Type
): PlanUnderReview => ({ ...planUnderReview, plan: revisePlan(planUnderReview.plan) })

/** A write ready to send: every record decided. */
type ReadyWrite = Data.TaggedEnum.Value<ImportWrite.Type, 'Ready'>

/**
 * `planUnderReview`'s write, when it is ready and writes something: what
 * Import sends; `None` while a record is undecided or nothing is to import.
 */
const writeToSendOf = (planUnderReview: PlanUnderReview): Option.Option<ReadyWrite> => {
  const { write } = reviewOfPlan(planUnderReview)
  return write._tag === 'Ready' && !ImportWrite.isNothingToImport(write)
    ? Option.some(write)
    : Option.none()
}

export { reviewOfPlan, revisedWith, writeToSendOf }
export type { PlanUnderReview, Review }
