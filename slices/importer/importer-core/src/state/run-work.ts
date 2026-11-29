/**
 * The effectful step of an import's state: a piece of the work it asks for,
 * done, and run into the event `ImportState.apply` takes.
 *
 * @packageDocumentation
 */
import {
  type FhirR4ResourcesHttpApiClient,
  persistTransactionBundle,
} from '@wildflowerhealthio/fhir-r4/clients'
import { type Data, DateTime, Effect } from 'effect'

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
 * What the work of an import runs with, which differs between the page and
 * a run with no reviewer: the formats it reads with and how it finds what
 * the server holds (`matchAgainstServer`, or `noServer`).
 *
 * @typeParam E - What `matcher` fails with
 * @typeParam R - What `registry`'s decodes require
 * @typeParam RMatch - What `matcher` requires
 */
interface WorkEnvironment<E, R, RMatch> {
  readonly registry: ReadRegistry<R>
  readonly matcher: Matcher<E, RMatch>
}

/**
 * Does a piece of work, failing with what `E` the matcher fails with: read
 * work requiring only what the environment requires, and any work, a write
 * included, the FHIR client besides.
 */
interface PerformWork<E, R> {
  (work: Work.Read): Effect.Effect<ImportEvent.Type, E, R>
  (work: Work.Type): Effect.Effect<ImportEvent.Type, E, R | FhirR4ResourcesHttpApiClient>
}

/**
 * Runs a piece of work, never failing: read work requiring only what the
 * environment requires, and any work, a write included, the FHIR client
 * besides.
 */
interface RunWork<R> {
  (work: Work.Read): Effect.Effect<ImportEvent.Type, never, R>
  (work: Work.Type): Effect.Effect<ImportEvent.Type, never, R | FhirR4ResourcesHttpApiClient>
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
 * `picks` read under `settings` and planned, at the clock's instant: the
 * instant the review's names are judged at, every read again after it
 * included.
 */
const readPicks = <E, R, RMatch>(
  { registry, matcher }: WorkEnvironment<E, R, RMatch>,
  { generation, picks, settings }: Data.TaggedEnum.Value<Work.Type, 'ReadPicks'>
): Effect.Effect<ImportEvent.Type, E, R | RMatch> =>
  Effect.all({
    readAt: DateTime.now,
    planned: Effect.flatMap(readBatchCopies(registry, settings, picks), planBatch(matcher)),
  }).pipe(
    Effect.map(({ readAt, planned }) => ImportEvent.ReadLanded({ generation, readAt, ...planned }))
  )

/**
 * `formats` of `batchCopies` read again under `settings`
 * (`rereadFormatCopies`), the other formats as read, and the whole batch
 * planned again: a setting can change a record's identifier, and so what
 * the server holds of it.
 */
const readFormatsAgain = <E, R, RMatch>(
  { registry, matcher }: WorkEnvironment<E, R, RMatch>,
  {
    generation,
    batchCopies,
    formats,
    settings,
  }: Data.TaggedEnum.Value<Work.Type, 'ReadFormatsAgain'>
): Effect.Effect<ImportEvent.Type, E, R | RMatch> =>
  Effect.reduce(formats, batchCopies, (rereading, format) =>
    rereadFormatCopies(registry, settings, format, rereading)
  ).pipe(
    Effect.flatMap(planBatch(matcher)),
    Effect.map((planned) => ImportEvent.ReadAgainLanded({ generation, ...planned }))
  )

/**
 * Do `work` with `environment`: read and plan the picks, read formats again
 * and plan the batch again, or send the write as one transaction
 * (`persistTransactionBundle`); give back the event that reports it,
 * carrying the generation `work` was started under.
 *
 * @param environment - The formats to read with and the matcher to match
 *   with
 * @returns A doer of work that fails with what the matcher fails with and
 *   logs nothing; read work requires what the environment requires, a write
 *   the FHIR client
 */
const performWork = <E, R, RMatch>(
  environment: WorkEnvironment<E, R, RMatch>
): PerformWork<E, R | RMatch> => {
  function perform(work: Work.Read): Effect.Effect<ImportEvent.Type, E, R | RMatch>
  function perform(
    work: Work.Type
  ): Effect.Effect<ImportEvent.Type, E, R | RMatch | FhirR4ResourcesHttpApiClient>
  function perform(
    work: Work.Type
  ): Effect.Effect<ImportEvent.Type, E, R | RMatch | FhirR4ResourcesHttpApiClient> {
    return Work.match(work, {
      ReadPicks: (readPicksWork) => readPicks(environment, readPicksWork),
      ReadFormatsAgain: (readAgainWork) => readFormatsAgain(environment, readAgainWork),
      SendWrite: ({ generation, resources }) =>
        Effect.map(persistTransactionBundle(resources), (outcomes) =>
          ImportEvent.WriteAnswered({ generation, outcomes })
        ),
    })
  }
  return perform
}

/**
 * Run `work` with `environment` as {@link performWork} does it, reporting a
 * failure rather than failing: a failure, a defect included, is logged with
 * `Effect.logError` and reported as the work's failure (`ReadFailed`,
 * `ReadAgainFailed`, `WriteUnanswered`).
 *
 * @param environment - The formats to read with and the matcher to match
 *   with
 * @returns A runner of work that never fails; read work requires what the
 *   environment requires, a write the FHIR client
 */
const runWork = <E, R, RMatch>(environment: WorkEnvironment<E, R, RMatch>): RunWork<R | RMatch> => {
  const perform = performWork(environment)
  function run(work: Work.Read): Effect.Effect<ImportEvent.Type, never, R | RMatch>
  function run(
    work: Work.Type
  ): Effect.Effect<ImportEvent.Type, never, R | RMatch | FhirR4ResourcesHttpApiClient>
  function run(
    work: Work.Type
  ): Effect.Effect<ImportEvent.Type, never, R | RMatch | FhirR4ResourcesHttpApiClient> {
    return Effect.catchAllCause(perform(work), (cause) =>
      Effect.as(Effect.logError(Work.failureMessageOf(work), cause), Work.failureReportOf(work))
    )
  }
  return run
}

export { performWork, runWork }
export type { RunWork, WorkEnvironment }
