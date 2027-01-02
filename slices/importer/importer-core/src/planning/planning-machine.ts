/**
 * The Planning machine: it turns picked files into a planned batch. It
 * waits on the files, then on the server's searches.
 *
 * @remarks
 * The import runs it in two places. At Planning, it is the whole phase. At
 * Reviewing, it reads again the file sets whose settings changed: a read
 * again.
 *
 * Reading the files runs Batch, Decode and Place. Planning the batch runs
 * Group, Find on server, Grade and Suggest. The machine takes an answer only when it
 * answers the very side effect it waits on. It hands on the planned batch,
 * or fails with the side effect that failed and why.
 *
 * @packageDocumentation
 */
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { type Cause, Data, DateTime, Duration, Effect } from 'effect'

import {
  type BatchAsRead,
  fileSetRecordsOf,
  type FileSet,
  type ImportPlan,
  type PlannedBatch,
  RequestedSettings,
} from '../domain/index.ts'
import type { FormatKind } from '../formats/index.ts'
import type * as FindCandidates from './plan-batch/find-on-server/find-candidates.ts'
import type * as FindExternalReferenceTargets from './plan-batch/find-on-server/find-external-reference-targets.ts'
import { planImport } from './plan-batch/plan-import.ts'
import * as PlanningFailure from './planning-failure.ts'
import type { ReadRegistry } from './read-files/claim-picks.ts'
import { readFileSetAgain, readPickedFiles } from './read-files/read-picked-files.ts'

/**
 * A thing for the Planning machine to do.
 *
 * - `ReadFiles`: read `picks`, each file set under its format's
 *   `defaultSettings`.
 * - `ReadFilesAgain`: read again the file sets of `batch` whose settings in
 *   `settings` are not the ones they were read under.
 * - `PlanBatch`: match `batch`'s file-set records against the server and plan them.
 */
type SideEffect = Data.TaggedEnum<{
  ReadFiles: { readonly picks: readonly PickedFile.NamedBytes[] }
  ReadFilesAgain: {
    readonly batch: BatchAsRead
    readonly settings: RequestedSettings.Type
  }
  PlanBatch: { readonly batch: BatchAsRead }
}>

/** A read of picked files. */
type ReadFiles = Data.TaggedEnum.Value<SideEffect, 'ReadFiles'>
/** A read again of some file sets of a batch. */
type ReadFilesAgain = Data.TaggedEnum.Value<SideEffect, 'ReadFilesAgain'>
/** A batch to find candidates and external reference targets for on the server, and plan. */
type PlanBatch = Data.TaggedEnum.Value<SideEffect, 'PlanBatch'>

const SideEffect = Data.taggedEnum<SideEffect>()

/**
 * A side effect's answer. Each names the side effect it answers in
 * `answers`.
 *
 * - `FilesWereRead`: the picks read as `batch`.
 * - `FilesWereReadAgain`: the batch read again as `batch`.
 * - `ReadingFilesFailed`: a read or a read again failed, for `failure`.
 * - `BatchWasPlanned`: the batch planned as `plan`.
 * - `PlanningBatchFailed`: Find on server for the batch (its candidates or its
 *   external reference targets) or planning it failed, for `failure`.
 */
type Event = Data.TaggedEnum<{
  FilesWereRead: { readonly answers: ReadFiles; readonly batch: BatchAsRead }
  FilesWereReadAgain: { readonly answers: ReadFilesAgain; readonly batch: BatchAsRead }
  ReadingFilesFailed: {
    readonly answers: ReadFiles | ReadFilesAgain
    readonly failure: PlanningFailure.OfReadFiles
  }
  BatchWasPlanned: { readonly answers: PlanBatch; readonly plan: ImportPlan.Type }
  PlanningBatchFailed: {
    readonly answers: PlanBatch
    readonly failure: PlanningFailure.OfPlanBatch
  }
}>

const Event = Data.taggedEnum<Event>()

/**
 * Where the Planning machine is, and the side effect it waits on.
 *
 * - `ReadingFiles`: the files are read, or read again.
 * - `PlanningBatch`: candidates and external reference targets for the batch as
 *   read are found on the server (Find on server) and it is planned.
 */
type State = Data.TaggedEnum<{
  ReadingFiles: { readonly waitingOn: ReadFiles | ReadFilesAgain }
  PlanningBatch: { readonly waitingOn: PlanBatch }
}>

const State = Data.taggedEnum<State>()

/** What the Planning machine fails with: the side effect that failed, and why. */
interface SideEffectFailure {
  readonly sideEffect: SideEffect
  readonly failure: PlanningFailure.Type
}

/** What the Planning machine's apply gives the import: it is unchanged, continues, hands on the planned batch, or fails with the side effect that failed and why. */
type Outcome = Machine.Outcome<State, SideEffect, PlannedBatch, SideEffectFailure>

/** The Planning machine started reading `picks`, and the read to run. */
const startReadingFiles = (
  picks: readonly PickedFile.NamedBytes[]
): Machine.Transition<State, SideEffect> => {
  const readFiles = SideEffect.ReadFiles({ picks })
  return { destination: State.ReadingFiles({ waitingOn: readFiles }), sideEffects: [readFiles] }
}

/**
 * The Planning machine started reading `plannedBatch`'s batch again under
 * `settings`, each file set's requested settings, and the read again to
 * run. It reads again every file set whose settings in `settings` are not
 * the ones it was read under. The batch keeps the instant it was first
 * read.
 */
const startReadingFilesAgain = (
  settings: RequestedSettings.Type,
  { fileSets, unreadableFiles, unrecognizedFiles, duplicateFiles, readAt }: PlannedBatch
): Machine.Transition<State, SideEffect> => {
  const readFilesAgain = SideEffect.ReadFilesAgain({
    batch: { fileSets, unreadableFiles, unrecognizedFiles, duplicateFiles, readAt },
    settings,
  })
  return {
    destination: State.ReadingFiles({ waitingOn: readFilesAgain }),
    sideEffects: [readFilesAgain],
  }
}

/** The files were read, or read again, while the machine read them: plan the batch as read. */
const applyFilesWereRead = ({
  event,
}: {
  readonly state: Data.TaggedEnum.Value<State, 'ReadingFiles'>
  readonly event: Data.TaggedEnum.Value<Event, 'FilesWereRead' | 'FilesWereReadAgain'>
}): Outcome => {
  const planBatch = SideEffect.PlanBatch({ batch: event.batch })
  return Machine.Outcome.Continues({
    destination: State.PlanningBatch({ waitingOn: planBatch }),
    sideEffects: [planBatch],
  })
}

/** The batch was planned while the machine planned it: hand on the batch as read, and its plan. */
const applyBatchWasPlanned = ({
  event,
}: {
  readonly state: Data.TaggedEnum.Value<State, 'PlanningBatch'>
  readonly event: Data.TaggedEnum.Value<Event, 'BatchWasPlanned'>
}): Outcome => Machine.Outcome.Finished({ handedOn: { ...event.answers.batch, plan: event.plan } })

/** Reading the files failed: fail with the read that failed, and why. */
const applyReadingFilesFailed = ({
  event,
}: {
  readonly state: Data.TaggedEnum.Value<State, 'ReadingFiles'>
  readonly event: Data.TaggedEnum.Value<Event, 'ReadingFilesFailed'>
}): Outcome =>
  Machine.Outcome.Failed({ failure: { sideEffect: event.answers, failure: event.failure } })

/** Planning the batch failed: fail with the plan that failed, and why. */
const applyPlanningBatchFailed = ({
  event,
}: {
  readonly state: Data.TaggedEnum.Value<State, 'PlanningBatch'>
  readonly event: Data.TaggedEnum.Value<Event, 'PlanningBatchFailed'>
}): Outcome =>
  Machine.Outcome.Failed({ failure: { sideEffect: event.answers, failure: event.failure } })

/**
 * `state` after `event`.
 *
 * - The files were read, or read again: plan the batch as read.
 * - The batch was planned: hand on the batch as read, and its plan.
 * - Reading the files or planning the batch failed: fail.
 *
 * An event is taken only when it answers the very side effect `state`
 * waits on, compared by reference. Any other event changes nothing.
 *
 * @remarks
 * Past the reference check, an event answers the side effect its state
 * waits on, so the pairs that give `Unchanged` below cannot be reached.
 * They are listed so a new event or state must be decided at each.
 */
// oxlint-disable no-shadow -- each match case's `state` and `event` are the outer ones, narrowed
const apply = ({ state, event }: { readonly state: State; readonly event: Event }): Outcome =>
  event.answers !== state.waitingOn
    ? Machine.Outcome.Unchanged()
    : State.$match(state, {
        ReadingFiles: (state) =>
          Event.$match(event, {
            FilesWereRead: (event) => applyFilesWereRead({ state, event }),
            FilesWereReadAgain: (event) => applyFilesWereRead({ state, event }),
            ReadingFilesFailed: (event) => applyReadingFilesFailed({ state, event }),
            BatchWasPlanned: () => Machine.Outcome.Unchanged(),
            PlanningBatchFailed: () => Machine.Outcome.Unchanged(),
          }),
        PlanningBatch: (state) =>
          Event.$match(event, {
            FilesWereRead: () => Machine.Outcome.Unchanged(),
            FilesWereReadAgain: () => Machine.Outcome.Unchanged(),
            ReadingFilesFailed: () => Machine.Outcome.Unchanged(),
            BatchWasPlanned: (event) => applyBatchWasPlanned({ state, event }),
            PlanningBatchFailed: (event) => applyPlanningBatchFailed({ state, event }),
          }),
      })
// oxlint-enable no-shadow

/**
 * The answer to `sideEffect` when it failed or never ran:
 * `ReadingFilesFailed` for `ReadFiles` or `ReadFilesAgain`, as
 * `FilesNotRead`, and `PlanningBatchFailed` for `PlanBatch`, as
 * `MatchingFailed`, since nothing says it ran out of time, that a stored
 * record was unreadable or that matches were out of reach.
 */
const failedAnswerTo = (sideEffect: SideEffect): Event =>
  SideEffect.$match(sideEffect, {
    ReadFiles: (readFiles) =>
      Event.ReadingFilesFailed({ answers: readFiles, failure: PlanningFailure.FilesNotRead() }),
    ReadFilesAgain: (readFilesAgain) =>
      Event.ReadingFilesFailed({
        answers: readFilesAgain,
        failure: PlanningFailure.FilesNotRead(),
      }),
    PlanBatch: (planBatch) =>
      Event.PlanningBatchFailed({
        answers: planBatch,
        failure: PlanningFailure.MatchingFailed(),
      }),
  })

/**
 * `answer` as it is, or `failedAnswerOf(cause)` when it fails, dies or
 * raises an interruption inside its run with `cause`. The failure is
 * logged with `Effect.logError` as `message`. A run interrupted from
 * outside answers nothing.
 */
const answeredOrLoggedAs =
  (message: string, failedAnswerOf: (cause: Cause.Cause<unknown>) => Event) =>
  <R>(answer: Effect.Effect<Event, unknown, R>): Effect.Effect<Event, never, R> =>
    Effect.catchAllCause(answer, (cause) =>
      Effect.as(Effect.logError(message, cause), failedAnswerOf(cause))
    )

/**
 * How long a read or a read again may run before it is given up as
 * `ReadingTimedOut`.
 *
 * @remarks
 * Reading runs on this device, with no server to wait on, but a batch can
 * be big: a DICOM study of hundreds of files, or long PDF reports on a slow
 * device. Five minutes is well past a big batch's read, so only a read
 * that is stuck reaches it.
 */
const READING_FILES_TIME_LIMIT = Duration.minutes(5)

/**
 * How long planning a batch may run before it is given up as
 * `MatchingTimedOut`.
 *
 * @remarks
 * Planning searches the server for every record of the batch and for the
 * targets of its external references, a search each, so a big batch sends
 * hundreds. Five minutes is well past a big batch's searches against a slow
 * server, so only a server that has stopped answering reaches it.
 */
const PLANNING_BATCH_TIME_LIMIT = Duration.minutes(5)

/**
 * The answer to `readFiles`: its picks read (`readPickedFiles`), as a
 * batch read at the clock's instant when the read starts, in the current
 * time zone (`DateTime.nowInCurrentZone`).
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption raised inside
 * the run is logged and answered with `ReadingFilesFailed`, and so is a
 * run that outlasts {@link READING_FILES_TIME_LIMIT}, which is interrupted.
 * The answer says why (`PlanningFailure.ofReadFilesCause`): a run that
 * outlasted the limit is told from one that failed.
 *
 * @param registry - The formats to read with
 * @param readFiles - The read to run
 */
const handleReadFilesSideEffect = <R>(
  registry: ReadRegistry<R>,
  readFiles: ReadFiles
): Effect.Effect<Event, never, R | DateTime.CurrentTimeZone> => {
  return Effect.all({
    readAt: DateTime.nowInCurrentZone,
    read: readPickedFiles(registry, readFiles.picks),
  }).pipe(
    Effect.timeout(READING_FILES_TIME_LIMIT),
    Effect.map(({ readAt, read }) =>
      Event.FilesWereRead({ answers: readFiles, batch: { ...read, readAt } })
    ),
    answeredOrLoggedAs('The picked files could not be read', (cause) =>
      Event.ReadingFilesFailed({
        answers: readFiles,
        failure: PlanningFailure.ofReadFilesCause(cause),
      })
    )
  )
}

/**
 * `fileSet` read again under its settings in `settings`
 * (`readFileSetAgain`) when they are not the ones it was read under, else
 * `fileSet` as it is.
 */
const readAgainIfSettingsChanged = <K extends FormatKind, R>(
  registry: ReadRegistry<R>,
  settings: RequestedSettings.Type,
  fileSet: FileSet.Of<K>
): Effect.Effect<FileSet.Of<K>, never, R> =>
  RequestedSettings.hasSettingsChanged(settings, fileSet)
    ? readFileSetAgain(registry, fileSet, RequestedSettings.requestedSettingsOf(settings, fileSet))
    : Effect.succeed(fileSet)

/**
 * The answer to `readFilesAgain`: each file set of its batch whose
 * settings in its settings are not the ones it was read under, read again
 * under them (`readFileSetAgain`). The other file sets stay as read, each
 * in its place, and the batch keeps the instant it was first read.
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption raised inside
 * the run is logged and answered with `ReadingFilesFailed`, and so is a
 * run that outlasts {@link READING_FILES_TIME_LIMIT}, which is interrupted.
 * The answer says why (`PlanningFailure.ofReadFilesCause`): a run that
 * outlasted the limit is told from one that failed.
 *
 * @param registry - The formats to read with
 * @param readFilesAgain - The read again to run
 */
const handleReadFilesAgainSideEffect = <R>(
  registry: ReadRegistry<R>,
  readFilesAgain: ReadFilesAgain
): Effect.Effect<Event, never, R> => {
  const { batch, settings } = readFilesAgain
  return Effect.forEach(
    batch.fileSets,
    (fileSet) => readAgainIfSettingsChanged(registry, settings, fileSet),
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.timeout(READING_FILES_TIME_LIMIT),
    Effect.map((fileSets) =>
      Event.FilesWereReadAgain({ answers: readFilesAgain, batch: { ...batch, fileSets } })
    ),
    answeredOrLoggedAs('The files could not be read again under the new settings', (cause) =>
      Event.ReadingFilesFailed({
        answers: readFilesAgain,
        failure: PlanningFailure.ofReadFilesCause(cause),
      })
    )
  )
}

/**
 * The answer to `planBatch`: its batch's file-set records given their candidates
 * by `findCandidates`, their external references' targets by
 * `findExternalReferenceTargets`, and planned (`planImport`).
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption raised inside
 * the run is logged and answered with `PlanningBatchFailed`, and so is a
 * run that outlasts {@link PLANNING_BATCH_TIME_LIMIT}, which is interrupted.
 * The answer says why (`PlanningFailure.ofPlanBatchCause`): a run that
 * outlasted the limit is told from one that failed, and a stored record a
 * finder could not read is named.
 *
 * @param findCandidates - How the plan finds what the server holds of the records
 * @param findExternalReferenceTargets - How the plan finds what the server
 *   holds of the external references' targets
 * @param planBatch - The batch to plan
 */
const handlePlanBatchSideEffect = <E, R>(
  findCandidates: FindCandidates.Type<E, R>,
  findExternalReferenceTargets: FindExternalReferenceTargets.Type<E, R>,
  planBatch: PlanBatch
): Effect.Effect<Event, never, R> =>
  planImport(fileSetRecordsOf(planBatch.batch), findCandidates, findExternalReferenceTargets).pipe(
    Effect.timeout(PLANNING_BATCH_TIME_LIMIT),
    Effect.map((plan) => Event.BatchWasPlanned({ answers: planBatch, plan })),
    answeredOrLoggedAs("The files' records could not be matched against the server", (cause) =>
      Event.PlanningBatchFailed({
        answers: planBatch,
        failure: PlanningFailure.ofPlanBatchCause(cause),
      })
    )
  )

/**
 * What the Planning machine's handlers run with: the formats they read
 * with, and how they find what the server holds of the records and of the
 * external references' targets (`FindCandidates.findCandidatesOnServer` and
 * `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` on the
 * page).
 *
 * @typeParam E - What either finder fails with
 * @typeParam R - What `registry`'s decodes and the finders require between them
 */
interface Environment<E, R> {
  readonly registry: ReadRegistry<R>
  readonly findCandidates: FindCandidates.Type<E, R>
  readonly findExternalReferenceTargets: FindExternalReferenceTargets.Type<E, R>
}

/**
 * The answer to `sideEffect`, from its own handler. It never fails.
 *
 * @param environment - The formats to read with and how the server's records are found
 * @param sideEffect - The side effect to run
 */
const handleSideEffect = <E, R>(
  environment: Environment<E, R>,
  sideEffect: SideEffect
): Effect.Effect<Event, never, R | DateTime.CurrentTimeZone> =>
  SideEffect.$match(sideEffect, {
    ReadFiles: (readFiles) => handleReadFilesSideEffect(environment.registry, readFiles),
    ReadFilesAgain: (readFilesAgain) =>
      handleReadFilesAgainSideEffect(environment.registry, readFilesAgain),
    PlanBatch: (planBatch) =>
      handlePlanBatchSideEffect(
        environment.findCandidates,
        environment.findExternalReferenceTargets,
        planBatch
      ),
  })

export {
  apply,
  Event,
  failedAnswerTo,
  handlePlanBatchSideEffect,
  handleReadFilesAgainSideEffect,
  handleReadFilesSideEffect,
  handleSideEffect,
  PLANNING_BATCH_TIME_LIMIT,
  READING_FILES_TIME_LIMIT,
  SideEffect,
  startReadingFiles,
  startReadingFilesAgain,
  State,
}
export type { Environment, PlanBatch, ReadFiles, ReadFilesAgain, SideEffectFailure }
