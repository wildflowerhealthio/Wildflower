/**
 * The Planning machine: it turns picked files into a planned batch. It
 * waits on the files, then on the server's searches.
 *
 * @remarks
 * The import runs it in two places. At Planning, it is the whole phase. At
 * Reviewing, it reads the batch again under changed settings: a read
 * again.
 *
 * Reading the files runs Batch, Decode and Place. Matching the batch runs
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
  readBatchCopies,
  rereadFormatCopies,
} from '../read/read-batch-copies.ts'
import { type FormatKind, formatsChangedBetween, type FormatSettings } from '../registry.ts'

/**
 * A thing for the Planning machine to do.
 *
 * - `Read`: read `picks` under `settings`.
 * - `ReadAgain`: read `formats` of `batchCopies` again under `settings`.
 *   The batch was first read at `readAt`.
 * - `Match`: match `batchCopies`, read under `settings` at `readAt`,
 *   against the server, and plan it.
 */
type SideEffect = Data.TaggedEnum<{
  Read: {
    readonly picks: readonly PickedFile.NamedBytes[]
    readonly settings: FormatSettings
  }
  ReadAgain: {
    readonly batchCopies: BatchCopies
    readonly formats: readonly FormatKind[]
    readonly settings: FormatSettings
    readonly readAt: DateTime.Utc
  }
  Match: {
    readonly batchCopies: BatchCopies
    readonly settings: FormatSettings
    readonly readAt: DateTime.Utc
  }
}>

/** A read of picked files. */
type Read = Data.TaggedEnum.Value<SideEffect, 'Read'>
/** A read again of some formats of a batch. */
type ReadAgain = Data.TaggedEnum.Value<SideEffect, 'ReadAgain'>
/** A match of a batch against the server. */
type Match = Data.TaggedEnum.Value<SideEffect, 'Match'>

const SideEffect = Data.taggedEnum<SideEffect>()

/**
 * A side effect's answer. Each names the side effect it answers in
 * `answers`.
 *
 * - `ReadFinished`: the picks read as `batchCopies`. The read started at
 *   `readAt`.
 * - `ReadAgainFinished`: the batch read again as `batchCopies`.
 * - `ReadFailed`: a read or a read again failed.
 * - `MatchFinished`: the batch planned as `plan`.
 * - `MatchFailed`: the match failed.
 */
type Event = Data.TaggedEnum<{
  ReadFinished: {
    readonly answers: Read
    readonly batchCopies: BatchCopies
    readonly readAt: DateTime.Utc
  }
  ReadAgainFinished: { readonly answers: ReadAgain; readonly batchCopies: BatchCopies }
  ReadFailed: { readonly answers: Read | ReadAgain }
  MatchFinished: { readonly answers: Match; readonly plan: ImportPlan.Type }
  MatchFailed: { readonly answers: Match }
}>

const Event = Data.taggedEnum<Event>()

/**
 * Where the Planning machine is, and the side effect it waits on.
 *
 * - `Reading`: the files are read, or read again.
 * - `Matching`: the batch as read is matched against the server.
 */
type State = Data.TaggedEnum<{
  Reading: { readonly waitingOn: Read | ReadAgain }
  Matching: { readonly waitingOn: Match }
}>

const State = Data.taggedEnum<State>()

/** What the Planning machine's apply gives the import: it is unchanged, continues, hands on the planned batch, or fails with the side effect that failed. */
type Outcome = Machine.Outcome<State, SideEffect, PlannedBatch, SideEffect>

/** The Planning machine reading `read`, and the read to run. */
const reading = (read: Read | ReadAgain): Machine.Applied<State, SideEffect> => ({
  state: State.Reading({ waitingOn: read }),
  sideEffects: [read],
})

/** The Planning machine started on `picks`, read under `settings`. */
const fromPicks = (
  settings: FormatSettings,
  picks: readonly PickedFile.NamedBytes[]
): Machine.Applied<State, SideEffect> => reading(SideEffect.Read({ picks, settings }))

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
  reading(
    SideEffect.ReadAgain({
      batchCopies: plannedBatch.batchCopies,
      formats: formatsChangedBetween(plannedBatch.settings, settings),
      settings,
      readAt: plannedBatch.readAt,
    })
  )

/** Planning matching `match`, and the match to run. */
const matching = (match: Match): Outcome =>
  Machine.Outcome.Continues({ state: State.Matching({ waitingOn: match }), sideEffects: [match] })

/**
 * `state` after `event`.
 *
 * - A read finished: match the batch, under the read's settings, at the
 *   instant the batch was first read.
 * - A match finished: hand on the planned batch.
 * - A read or a match failed: fail.
 *
 * An event is taken only when it answers the very side effect `state`
 * waits on, compared by reference. Any other event changes nothing.
 */
const apply = (state: State, event: Event): Outcome =>
  event.answers !== state.waitingOn
    ? Machine.Outcome.Unchanged()
    : Event.$match(event, {
        ReadFinished: ({ answers, batchCopies, readAt }) =>
          matching(SideEffect.Match({ batchCopies, settings: answers.settings, readAt })),
        ReadAgainFinished: ({ answers, batchCopies }) =>
          matching(
            SideEffect.Match({ batchCopies, settings: answers.settings, readAt: answers.readAt })
          ),
        ReadFailed: ({ answers }) => Machine.Outcome.Failed({ failure: answers }),
        MatchFinished: ({ answers, plan }) =>
          Machine.Outcome.Finished({
            handedOn: {
              batchCopies: answers.batchCopies,
              settings: answers.settings,
              readAt: answers.readAt,
              plan,
            },
          }),
        MatchFailed: ({ answers }) => Machine.Outcome.Failed({ failure: answers }),
      })

/**
 * The answer to `sideEffect` when it failed or never ran: `ReadFailed` for
 * a read or a read again, `MatchFailed` for a match. Each handler answers
 * its own failure with it.
 */
const failedAnswerTo = (sideEffect: SideEffect): Event =>
  SideEffect.$match(sideEffect, {
    Read: (read) => Event.ReadFailed({ answers: read }),
    ReadAgain: (readAgain) => Event.ReadFailed({ answers: readAgain }),
    Match: (match) => Event.MatchFailed({ answers: match }),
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
 * (`readBatchCopies`). The read is timed at the clock's instant when it
 * starts.
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption is logged and
 * answered with `ReadFailed`.
 *
 * @param registry - The formats to read with
 * @param sideEffect - The read
 */
const handleReadSideEffect = <R>(
  registry: ReadRegistry<R>,
  sideEffect: Read
): Effect.Effect<Event, never, R> =>
  Effect.all({
    readAt: DateTime.now,
    batchCopies: readBatchCopies(registry, sideEffect.settings, sideEffect.picks),
  }).pipe(
    Effect.map(({ readAt, batchCopies }) =>
      Event.ReadFinished({ answers: sideEffect, batchCopies, readAt })
    ),
    answeredOrLoggedAs('The picked files could not be read', failedAnswerTo(sideEffect))
  )

/**
 * The answer to `sideEffect`: its formats of its batch read again under
 * its settings (`rereadFormatCopies`). The other formats stay as read.
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption is logged and
 * answered with `ReadFailed`.
 *
 * @param registry - The formats to read with
 * @param sideEffect - The read again
 */
const handleReadAgainSideEffect = <R>(
  registry: ReadRegistry<R>,
  sideEffect: ReadAgain
): Effect.Effect<Event, never, R> =>
  Effect.reduce(sideEffect.formats, sideEffect.batchCopies, (batchCopies, format) =>
    rereadFormatCopies(registry, sideEffect.settings, format, batchCopies)
  ).pipe(
    Effect.map((batchCopies) => Event.ReadAgainFinished({ answers: sideEffect, batchCopies })),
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
 * answered with `MatchFailed`.
 *
 * @param matcher - How the plan finds what the server holds
 * @param sideEffect - The match
 */
const handleMatchSideEffect = <E, R>(
  matcher: Matcher<E, R>,
  sideEffect: Match
): Effect.Effect<Event, never, R> =>
  planImport(copiesOf(sideEffect.batchCopies), matcher).pipe(
    Effect.map((plan) => Event.MatchFinished({ answers: sideEffect, plan })),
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
    Read: (read) => handleReadSideEffect(environment.registry, read),
    ReadAgain: (readAgain) => handleReadAgainSideEffect(environment.registry, readAgain),
    Match: (match) => handleMatchSideEffect(environment.matcher, match),
  })

export {
  again,
  apply,
  Event,
  failedAnswerTo,
  fromPicks,
  handleMatchSideEffect,
  handleReadAgainSideEffect,
  handleReadSideEffect,
  handleSideEffect,
  SideEffect,
  State,
}
export type { Environment, Match, Read, ReadAgain }
