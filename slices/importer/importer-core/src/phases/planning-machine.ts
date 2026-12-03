/**
 * The Planning machine: it turns picked files into a planned batch. It
 * waits on the files, then on the server's searches.
 *
 * @remarks
 * The import runs it in two places. At Planning, it is the whole phase. At
 * Reviewing, it reads the batch again under changed settings: a read
 * again.
 *
 * Reading the files runs Batch, Decode and Place. Planning the batch runs
 * Group, Match and Suggest. The machine takes an answer only when it
 * answers the very side effect it waits on. It hands on the planned batch,
 * or fails with the side effect that failed.
 *
 * @packageDocumentation
 */
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Data, DateTime, Effect } from 'effect'

import type { ReadRegistry } from '../pipeline/1-batch/claim-picks.ts'
import type { Matcher } from '../pipeline/5-match/matcher.ts'
import type * as ImportPlan from '../pipeline/plan/import-plan.ts'
import { planImport } from '../pipeline/plan/plan-import.ts'
import type { PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import {
  type BatchCopies,
  copiesOf,
  readPickedFiles,
  readFormatAgain,
} from '../read/read-picked-files.ts'
import { type FormatKind, formatsChangedBetween, type FormatSettings } from '../registry.ts'

/**
 * A thing for the Planning machine to do.
 *
 * - `ReadFiles`: read `picks` under `settings`.
 * - `ReadFilesAgain`: read `formats` of `batchCopies` again under
 *   `settings`. The batch was first read at `readAt`.
 * - `PlanBatch`: match `batchCopies` against the server and plan it. The
 *   batch was read under `settings` at `readAt`.
 */
type SideEffect = Data.TaggedEnum<{
  ReadFiles: {
    readonly picks: readonly PickedFile.NamedBytes[]
    readonly settings: FormatSettings
  }
  ReadFilesAgain: {
    readonly batchCopies: BatchCopies
    readonly formats: readonly FormatKind[]
    readonly settings: FormatSettings
    readonly readAt: DateTime.Utc
  }
  PlanBatch: {
    readonly batchCopies: BatchCopies
    readonly settings: FormatSettings
    readonly readAt: DateTime.Utc
  }
}>

/** A read of picked files. */
type ReadFiles = Data.TaggedEnum.Value<SideEffect, 'ReadFiles'>
/** A read again of some formats of a batch. */
type ReadFilesAgain = Data.TaggedEnum.Value<SideEffect, 'ReadFilesAgain'>
/** A batch to match against the server and plan. */
type PlanBatch = Data.TaggedEnum.Value<SideEffect, 'PlanBatch'>

const SideEffect = Data.taggedEnum<SideEffect>()

/**
 * A side effect's answer. Each names the side effect it answers in
 * `answers`.
 *
 * - `FilesRead`: the picks read as `batchCopies`. The read started at
 *   `readAt`.
 * - `FilesReadAgain`: the batch read again as `batchCopies`.
 * - `ReadingFilesFailed`: a read or a read again failed.
 * - `BatchPlanned`: the batch planned as `plan`.
 * - `PlanningBatchFailed`: matching or planning the batch failed.
 */
type Event = Data.TaggedEnum<{
  FilesRead: {
    readonly answers: ReadFiles
    readonly batchCopies: BatchCopies
    readonly readAt: DateTime.Utc
  }
  FilesReadAgain: { readonly answers: ReadFilesAgain; readonly batchCopies: BatchCopies }
  ReadingFilesFailed: { readonly answers: ReadFiles | ReadFilesAgain }
  BatchPlanned: { readonly answers: PlanBatch; readonly plan: ImportPlan.Type }
  PlanningBatchFailed: { readonly answers: PlanBatch }
}>

const Event = Data.taggedEnum<Event>()

/**
 * Where the Planning machine is, and the side effect it waits on.
 *
 * - `ReadingFiles`: the files are read, or read again.
 * - `PlanningBatch`: the batch as read is matched against the server and
 *   planned.
 */
type State = Data.TaggedEnum<{
  ReadingFiles: { readonly waitingOn: ReadFiles | ReadFilesAgain }
  PlanningBatch: { readonly waitingOn: PlanBatch }
}>

const State = Data.taggedEnum<State>()

/** What the Planning machine's apply gives the import: it is unchanged, continues, hands on the planned batch, or fails with the side effect that failed. */
type Outcome = Machine.Outcome<State, SideEffect, PlannedBatch, SideEffect>

/** The Planning machine waiting on `read`, and the read to run. */
const readingFiles = (read: ReadFiles | ReadFilesAgain): Machine.Applied<State, SideEffect> => ({
  state: State.ReadingFiles({ waitingOn: read }),
  sideEffects: [read],
})

/** The Planning machine started on `picks`, read under `settings`. */
const fromPicks = (
  settings: FormatSettings,
  picks: readonly PickedFile.NamedBytes[]
): Machine.Applied<State, SideEffect> => readingFiles(SideEffect.ReadFiles({ picks, settings }))

/**
 * The Planning machine started again on `plannedBatch`'s batch, under
 * `settings`. It
 * reads again every format whose settings differ from those the batch was
 * read under. The batch keeps the instant it was first read.
 */
const again = (
  settings: FormatSettings,
  plannedBatch: PlannedBatch
): Machine.Applied<State, SideEffect> =>
  readingFiles(
    SideEffect.ReadFilesAgain({
      batchCopies: plannedBatch.batchCopies,
      formats: formatsChangedBetween(plannedBatch.settings, settings),
      settings,
      readAt: plannedBatch.readAt,
    })
  )

/** The Planning machine waiting on `planBatch`, and `planBatch` to run. */
const planningBatch = (planBatch: PlanBatch): Outcome =>
  Machine.Outcome.Continues({
    state: State.PlanningBatch({ waitingOn: planBatch }),
    sideEffects: [planBatch],
  })

/**
 * `state` after `event`.
 *
 * - The files read, or read again: plan the batch, under the read's
 *   settings, at the instant the batch was first read.
 * - The batch planned: hand on the planned batch.
 * - Reading the files or planning the batch failed: fail.
 *
 * An event is taken only when it answers the very side effect `state`
 * waits on, compared by reference. Any other event changes nothing.
 */
const apply = (state: State, event: Event): Outcome =>
  event.answers !== state.waitingOn
    ? Machine.Outcome.Unchanged()
    : Event.$match(event, {
        FilesRead: ({ answers, batchCopies, readAt }) =>
          planningBatch(SideEffect.PlanBatch({ batchCopies, settings: answers.settings, readAt })),
        FilesReadAgain: ({ answers, batchCopies }) =>
          planningBatch(
            SideEffect.PlanBatch({
              batchCopies,
              settings: answers.settings,
              readAt: answers.readAt,
            })
          ),
        ReadingFilesFailed: ({ answers }) => Machine.Outcome.Failed({ failure: answers }),
        BatchPlanned: ({ answers, plan }) =>
          Machine.Outcome.Finished({
            handedOn: {
              batchCopies: answers.batchCopies,
              settings: answers.settings,
              readAt: answers.readAt,
              plan,
            },
          }),
        PlanningBatchFailed: ({ answers }) => Machine.Outcome.Failed({ failure: answers }),
      })

/**
 * The answer to `sideEffect` when it failed or never ran:
 * `ReadingFilesFailed` for `ReadFiles` or `ReadFilesAgain`,
 * `PlanningBatchFailed` for `PlanBatch`. Each handler answers its own
 * failure with it.
 */
const failedAnswerTo = (sideEffect: SideEffect): Event =>
  SideEffect.$match(sideEffect, {
    ReadFiles: (read) => Event.ReadingFilesFailed({ answers: read }),
    ReadFilesAgain: (readAgain) => Event.ReadingFilesFailed({ answers: readAgain }),
    PlanBatch: (planBatch) => Event.PlanningBatchFailed({ answers: planBatch }),
  })

/**
 * `answer` as it is, or `failed` when it fails, dies or is interrupted.
 * The failure is logged with `Effect.logError` as `message`.
 */
const answeredOrLoggedAs =
  (message: string, failed: Event) =>
  <R>(answer: Effect.Effect<Event, unknown, R>): Effect.Effect<Event, never, R> =>
    Effect.catchAllCause(answer, (cause) => Effect.as(Effect.logError(message, cause), failed))

/**
 * The answer to `sideEffect`: its picks read under its settings
 * (`readPickedFiles`). The read is timed at the clock's instant when it
 * starts.
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption is logged and
 * answered with `ReadingFilesFailed`.
 *
 * @param registry - The formats to read with
 * @param sideEffect - The read
 */
const handleReadFilesSideEffect = <R>(
  registry: ReadRegistry<R>,
  sideEffect: ReadFiles
): Effect.Effect<Event, never, R> =>
  Effect.all({
    readAt: DateTime.now,
    batchCopies: readPickedFiles(registry, sideEffect.settings, sideEffect.picks),
  }).pipe(
    Effect.map(({ readAt, batchCopies }) =>
      Event.FilesRead({ answers: sideEffect, batchCopies, readAt })
    ),
    answeredOrLoggedAs('The picked files could not be read', failedAnswerTo(sideEffect))
  )

/**
 * The answer to `sideEffect`: its formats of its batch read again under
 * its settings (`readFormatAgain`). The other formats stay as read.
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption is logged and
 * answered with `ReadingFilesFailed`.
 *
 * @param registry - The formats to read with
 * @param sideEffect - The read again
 */
const handleReadFilesAgainSideEffect = <R>(
  registry: ReadRegistry<R>,
  sideEffect: ReadFilesAgain
): Effect.Effect<Event, never, R> =>
  Effect.reduce(sideEffect.formats, sideEffect.batchCopies, (batchCopies, format) =>
    readFormatAgain(registry, sideEffect.settings, format, batchCopies)
  ).pipe(
    Effect.map((batchCopies) => Event.FilesReadAgain({ answers: sideEffect, batchCopies })),
    answeredOrLoggedAs(
      'The files could not be read again under the new settings',
      failedAnswerTo(sideEffect)
    )
  )

/**
 * The answer to `sideEffect`: its batch matched against the server by
 * `matcher` and planned (`planImport`).
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption is logged and
 * answered with `PlanningBatchFailed`.
 *
 * @param matcher - How the plan finds what the server holds
 * @param sideEffect - The batch to plan
 */
const handlePlanBatchSideEffect = <E, R>(
  matcher: Matcher<E, R>,
  sideEffect: PlanBatch
): Effect.Effect<Event, never, R> =>
  planImport(copiesOf(sideEffect.batchCopies), matcher).pipe(
    Effect.map((plan) => Event.BatchPlanned({ answers: sideEffect, plan })),
    answeredOrLoggedAs(
      "The files' records could not be matched against the server",
      failedAnswerTo(sideEffect)
    )
  )

/**
 * What the Planning machine's handlers run with: the formats they read
 * with, and how they find what the server holds (`matchAgainstServer` on
 * the page).
 *
 * @typeParam E - What `matcher` fails with
 * @typeParam R - What `registry`'s decodes and `matcher` require between them
 */
interface Environment<E, R> {
  readonly registry: ReadRegistry<R>
  readonly matcher: Matcher<E, R>
}

/**
 * The answer to `sideEffect`, from its own handler. It never fails.
 *
 * @param environment - The formats to read with and the matcher to match with
 * @param sideEffect - The side effect to run
 */
const handleSideEffect = <E, R>(
  environment: Environment<E, R>,
  sideEffect: SideEffect
): Effect.Effect<Event, never, R> =>
  SideEffect.$match(sideEffect, {
    ReadFiles: (read) => handleReadFilesSideEffect(environment.registry, read),
    ReadFilesAgain: (readAgain) => handleReadFilesAgainSideEffect(environment.registry, readAgain),
    PlanBatch: (planBatch) => handlePlanBatchSideEffect(environment.matcher, planBatch),
  })

export {
  again,
  apply,
  Event,
  failedAnswerTo,
  fromPicks,
  handlePlanBatchSideEffect,
  handleReadFilesAgainSideEffect,
  handleReadFilesSideEffect,
  handleSideEffect,
  SideEffect,
  State,
}
export type { Environment, PlanBatch, ReadFiles, ReadFilesAgain }
