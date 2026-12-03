/**
 * The review of a planned batch: what the page reads off it from
 * Reviewing to Done, and what Import writes. Building one runs Resolve.
 *
 * @packageDocumentation
 */
import { type Data, Option } from 'effect'

import { countTotals } from '../pipeline/7-resolve/count-totals.ts'
import * as ImportWrite from '../pipeline/7-resolve/import-write.ts'
import type * as PlanResolution from '../pipeline/7-resolve/plan-resolution.ts'
import type * as PlanTotals from '../pipeline/7-resolve/plan-totals.ts'
import { resolvePlan } from '../pipeline/7-resolve/resolve-plan.ts'
import type { PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import { type PossibleMerges, possibleMergesOf } from '../pipeline/plan/possible-merges.ts'

/**
 * A planned batch with what the page reads off it: the plan's resolution,
 * the resolution's totals and write, and the possible merges the cards and
 * rows show.
 *
 * @remarks
 * {@link reviewOf} builds one from a planned batch, and its resolution,
 * totals, write and possible merges are those of that batch's plan.
 */
interface Review extends PlannedBatch {
  readonly resolution: PlanResolution.Type
  readonly totals: PlanTotals.Type
  readonly write: ImportWrite.Type
  /** The possible merges of each entry of the plan that has an existing record. */
  readonly possibleMerges: PossibleMerges
}

/**
 * The review of `plannedBatch`. It resolves the plan at `readAt`
 * (`resolvePlan`), counts the totals, builds the write (`ImportWrite.of`)
 * and finds the possible merges (`possibleMergesOf`).
 *
 * @remarks
 * A pure function with no cache: each call resolves the plan again. The
 * page memoises it on the planned batch.
 */
const reviewOf = ({ batchCopies, settings, readAt, plan }: PlannedBatch): Review => {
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
export type { Review }
