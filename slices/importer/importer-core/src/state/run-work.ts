/**
 * Runs the work an import's state asks for. Each piece of work ends in an
 * event that `ImportState.apply` takes.
 *
 * @packageDocumentation
 */
import {
  type FhirR4ResourcesHttpApiClient,
  persistTransactionBundle,
} from '@wildflowerhealthio/fhir-r4/clients'
import { DateTime, Effect } from 'effect'

import type { ReadRegistry } from '../pipeline/1-batch/claim-picks.ts'
import type { Matcher } from '../pipeline/5-match/matcher.ts'
import type * as ImportPlan from '../pipeline/plan/import-plan.ts'
import { planImport } from '../pipeline/plan/plan-import.ts'
import {
  type BatchCopies,
  copiesOf,
  readBatchCopies,
  rereadFormatCopies,
} from '../read/read-batch-copies.ts'
import * as ImportEvent from './import-event.ts'
import * as Work from './work.ts'

/**
 * What the work of an import runs with: the formats it reads with, and
 * how it finds what the server holds (`matchAgainstServer` on the page).
 *
 * @typeParam E - What `matcher` fails with
 * @typeParam R - What `registry`'s decodes require
 * @typeParam RMatch - What `matcher` requires
 */
interface WorkEnvironment<E, R, RMatch> {
  readonly registry: ReadRegistry<R>
  readonly matcher: Matcher<E, RMatch>
}

/** `batchCopies` planned by `matcher`: the batch as read beside its plan. */
const planBatch =
  <E, RMatch>(matcher: Matcher<E, RMatch>) =>
  (
    batchCopies: BatchCopies
  ): Effect.Effect<
    { readonly batchCopies: BatchCopies; readonly plan: ImportPlan.Type },
    E,
    RMatch
  > =>
    Effect.map(planImport(copiesOf(batchCopies), matcher), (plan) => ({ batchCopies, plan }))

/**
 * `picks` read under `settings` and planned. The read is timed at the
 * clock's instant when it starts. The review judges names at that instant,
 * after every read again too.
 */
const readPicks = <E, R, RMatch>(
  { registry, matcher }: WorkEnvironment<E, R, RMatch>,
  { generation, picks, settings }: Work.ReadPicks
): Effect.Effect<ImportEvent.Type, E, R | RMatch> =>
  Effect.all({
    readAt: DateTime.now,
    planned: Effect.flatMap(readBatchCopies(registry, settings, picks), planBatch(matcher)),
  }).pipe(
    Effect.map(({ readAt, planned }) => ImportEvent.ReadLanded({ generation, readAt, ...planned }))
  )

/**
 * `formats` of `batchCopies` read again under `settings`
 * (`rereadFormatCopies`), and the whole batch planned again. The other
 * formats stay as read. The whole batch is planned again because a setting
 * can change a record's identifier, and so what the server holds of it.
 */
const readFormatsAgain = <E, R, RMatch>(
  { registry, matcher }: WorkEnvironment<E, R, RMatch>,
  { generation, batchCopies, formats, settings }: Work.ReadFormatsAgain
): Effect.Effect<ImportEvent.Type, E, R | RMatch> =>
  Effect.reduce(formats, batchCopies, (rereading, format) =>
    rereadFormatCopies(registry, settings, format, rereading)
  ).pipe(
    Effect.flatMap(planBatch(matcher)),
    Effect.map((planned) => ImportEvent.ReadAgainLanded({ generation, ...planned }))
  )

/**
 * Run `work` with `environment`. It reads and plans the picks, reads
 * formats again and plans the batch again, or sends the write as one
 * transaction (`persistTransactionBundle`). It gives back the event that
 * reports the work, under the generation `work` was started under.
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption included, is
 * logged with `Effect.logError` and reported as the work's failure
 * (`ReadFailed`, `ReadAgainFailed`, `WriteUnanswered`).
 *
 * @param environment - The formats to read with and the matcher to match
 *   with
 * @param work - The work the state asks for
 */
const runWork = <E, R, RMatch>(
  environment: WorkEnvironment<E, R, RMatch>,
  work: Work.Type
): Effect.Effect<ImportEvent.Type, never, R | RMatch | FhirR4ResourcesHttpApiClient> => {
  const done: Effect.Effect<ImportEvent.Type, E, R | RMatch | FhirR4ResourcesHttpApiClient> =
    Work.match(work, {
      ReadPicks: (readPicksWork) => readPicks(environment, readPicksWork),
      ReadFormatsAgain: (readAgainWork) => readFormatsAgain(environment, readAgainWork),
      SendWrite: ({ generation, resources }) =>
        Effect.map(persistTransactionBundle(resources), (outcomes) =>
          ImportEvent.WriteAnswered({ generation, outcomes })
        ),
    })
  return Effect.catchAllCause(done, (cause) =>
    Effect.as(Effect.logError(Work.failureMessageOf(work), cause), Work.failureReportOf(work))
  )
}

export { runWork }
export type { WorkEnvironment }
