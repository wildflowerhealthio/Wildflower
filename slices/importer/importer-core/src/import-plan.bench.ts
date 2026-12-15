import { HashSet, Option } from 'effect'
import { describe, test, type TestContext } from 'vite-plus/test'

import { ImportPlan, type PlanEntry, RecordChoice, RecordKeyed } from './domain/index.ts'
import { possibleMergesOf } from './review/possible-merges.ts'
import { resolvePlan } from './review/resolve/resolve-plan.ts'
import * as ReviewMachine from './review/review-machine.ts'
import {
  firstImportOf,
  mergingIntoEachOf,
  mergingIntoOneOf,
  prescribingImportAgainOf,
  prescribingImportOf,
  reImportOf,
  serverAfterFirstImportOf,
} from './testing/plan-at-scale.test-helpers.ts'
import { plannedBatchOf } from './testing/planned-batch.test-helpers.ts'
import { NOW, planOf } from './testing/resolve-plan.test-helpers.ts'

/**
 * Times the import plan's model in Node, at the sizes of a large import:
 * a plan built, its review started, a reviewer's choice, a plan resolved
 * once, and the possible merges where many records merge into one server
 * record. Run by `vp test bench` in this package, never by `vp test`.
 *
 * Each timing prints its median, minimum and maximum in milliseconds over
 * {@link RUN.iterations} runs after {@link RUN.warmupIterations} warm-up
 * runs, and its spread, the maximum less the minimum over the median.
 */

/** The prescriptions of a prescribing import at each size timed. */
const PRESCRIPTIONS = [500, 2000, 10_000] as const

/** The records merging into server records at each size timed. */
const MERGERS = [10, 50, 200] as const

/** Runs per timing: a fixed count, however long each takes. */
const RUN = { iterations: 7, warmupIterations: 2, time: 0, warmupTime: 0 } as const

/** Long enough for the slowest timing's runs. */
const TIMEOUT = { timeout: 60 * 60_000 }

/** The spread above which a timing is marked as noisy. */
const NOISY_SPREAD = 0.15

/** Times `workload` under `name`, each run after `beforeEach`, and prints the line of it. */
const timed = async (
  bench: TestContext['bench'],
  name: string,
  workload: () => unknown,
  beforeEach: () => void = () => undefined
): Promise<void> => {
  const { latency } = await bench(name, { beforeEach }, workload).run(RUN)
  const spread = (latency.max - latency.min) / latency.p50
  // oxlint-disable-next-line no-console -- a benchmark's output is the timings it prints
  console.log(
    [
      name.padEnd(56),
      `median ${latency.p50.toFixed(1).padStart(9)} ms`,
      `min ${latency.min.toFixed(1).padStart(9)} ms`,
      `max ${latency.max.toFixed(1).padStart(9)} ms`,
      `spread ${(spread * 100).toFixed(0).padStart(3)}%${spread > NOISY_SPREAD ? ' noisy' : ''}`,
    ].join('  ')
  )
}

/** The Review machine's state after `choice` is made for `entry` from `state`. */
const afterChoice = (
  state: ReviewMachine.State,
  entry: PlanEntry.Type,
  choice: RecordChoice.Type
): ReviewMachine.State => {
  const outcome = ReviewMachine.apply({
    state,
    event: ReviewMachine.Event.ChoiceMade({ keys: [RecordKeyed.keyOf(entry)], choice }),
  })
  if (outcome._tag !== 'Continues') throw new Error('A choice that changes no plan')
  return outcome.destination
}

/** The entry at `index` of `plan`, which a timing makes a choice for. */
const entryAt = (plan: ImportPlan.Type, index: number): PlanEntry.Type => {
  const entry = plan.entries.at(index)
  if (entry === undefined) throw new Error(`No entry at ${index}`)
  return entry
}

/** A merge into the server record `entry` merges into, taking `fieldsTaken`. */
const mergeTaking = (entry: PlanEntry.Type, fieldsTaken: readonly string[]): RecordChoice.Type =>
  RecordChoice.MergeIntoExistingRecord({
    existing: Option.getOrThrow(
      Option.flatMap(entry.suggestion.choice, RecordChoice.existingIfMerge)
    ),
    fieldsTaken: HashSet.fromIterable(fieldsTaken),
  })

describe.each(PRESCRIPTIONS)('a prescribing import of %i prescriptions', (prescriptions) => {
  test('first import', TIMEOUT, async ({ bench }) => {
    const fileSetRecords = prescribingImportOf(prescriptions)
    const plan = firstImportOf(prescriptions)
    const started = ReviewMachine.startReviewing(plannedBatchOf(plan))
    const tyra = entryAt(plan, 0)
    const prescription = entryAt(plan, plan.entries.length - Math.ceil(prescriptions / 2))
    const tyraSavedAgain = afterChoice(started, tyra, RecordChoice.SaveAsNewRecord())
    const at = `first n=${prescriptions}`

    await timed(bench, `T1 plan built ${at}`, () => plannedBatchOf(planOf(fileSetRecords)))
    await timed(bench, `T2 review started ${at}`, () =>
      ReviewMachine.startReviewing(plannedBatchOf(plan))
    )
    await timed(bench, `T3 prescription don't add ${at}`, () =>
      afterChoice(started, prescription, RecordChoice.DontAdd())
    )
    await timed(bench, `T4b Patient save as new again ${at}`, () =>
      afterChoice(tyraSavedAgain, tyra, RecordChoice.SaveAsNewRecord())
    )
    await timed(bench, `T4c Patient don't add ${at}`, () =>
      afterChoice(started, tyra, RecordChoice.DontAdd())
    )
    await timed(bench, `T6 resolvePlan ${at}`, () => resolvePlan(NOW, plan))
  })

  test('re-import', TIMEOUT, async ({ bench }) => {
    const fileSetRecords = prescribingImportAgainOf(prescriptions)
    const candidatesBy = serverAfterFirstImportOf(prescriptions)
    const plan = reImportOf(prescriptions)
    const started = ReviewMachine.startReviewing(plannedBatchOf(plan))
    const tyra = entryAt(plan, 0)
    const prescription = entryAt(plan, plan.entries.length - Math.ceil(prescriptions / 2))
    const takingGender = mergeTaking(tyra, ['gender'])
    const tyraMergedAgain = afterChoice(started, tyra, takingGender)
    const at = `again n=${prescriptions}`

    await timed(bench, `T1 plan built ${at}`, () =>
      plannedBatchOf(planOf(fileSetRecords, candidatesBy))
    )
    await timed(bench, `T2 review started ${at}`, () =>
      ReviewMachine.startReviewing(plannedBatchOf(plan))
    )
    await timed(bench, `T3 prescription don't add ${at}`, () =>
      afterChoice(started, prescription, RecordChoice.DontAdd())
    )
    await timed(bench, `T4a Patient merge taking nothing ${at}`, () =>
      afterChoice(started, tyra, mergeTaking(tyra, []))
    )
    await timed(bench, `T4b Patient same merge again ${at}`, () =>
      afterChoice(tyraMergedAgain, tyra, takingGender)
    )
    await timed(bench, `T4c Patient save as new ${at}`, () =>
      afterChoice(started, tyra, RecordChoice.SaveAsNewRecord())
    )
    await timed(bench, `T4c Patient don't add ${at}`, () =>
      afterChoice(started, tyra, RecordChoice.DontAdd())
    )
  })
})

/**
 * Times a choice on `plan`'s entry at `index`, the `contributor` in merge
 * order, which merges into a server record: a merge into it taking
 * nothing. First the possible merges of the plan with the choice made,
 * then the whole choice from `started`.
 */
const timeChoiceOnContributor = async ({
  bench,
  scenario,
  plan,
  started,
  contributor,
  index,
}: {
  readonly bench: TestContext['bench']
  readonly scenario: string
  readonly plan: ImportPlan.Type
  readonly started: ReviewMachine.State
  readonly contributor: string
  readonly index: number
}): Promise<void> => {
  const entry = entryAt(plan, index)
  const takingNothing = mergeTaking(entry, [])
  const keys = [RecordKeyed.keyOf(entry)]
  const at = `${scenario} k=${plan.entries.length} ${contributor}`
  let chosen = plan
  await timed(
    bench,
    `T7 possibleMergesOf ${at}`,
    () => possibleMergesOf(chosen),
    () => {
      chosen = ImportPlan.choose(plan, keys, takingNothing)
    }
  )
  await timed(bench, `T7 apply ChoiceMade ${at}`, () => afterChoice(started, entry, takingNothing))
}

describe.each(MERGERS)('%i records merging', (mergers) => {
  test.for([
    { scenario: 'into one', planOfMergers: mergingIntoOneOf },
    { scenario: 'into each', planOfMergers: mergingIntoEachOf },
  ])('$scenario', TIMEOUT, async ({ scenario, planOfMergers }, { bench }) => {
    const plan = planOfMergers(mergers)
    const started = ReviewMachine.startReviewing(plannedBatchOf(plan))
    const timing = { bench, scenario, plan, started }
    await timeChoiceOnContributor({ ...timing, contributor: 'first', index: 0 })
    await timeChoiceOnContributor({ ...timing, contributor: 'last', index: mergers - 1 })
  })
})
