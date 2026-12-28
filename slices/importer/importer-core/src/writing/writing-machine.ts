/**
 * The Writing machine: it sends a plan's write to the server as one
 * transaction. It waits on the server's write. The import runs it at
 * Writing.
 *
 * @remarks
 * It runs Write. It takes an answer only when it answers the very write it
 * waits on. It finishes when the server accepted every entry, and fails
 * with why the write did not end in an import.
 *
 * @packageDocumentation
 */
import {
  type BatchReadFailure,
  type BatchSubmitFailure,
  type FhirR4ResourcesHttpApiClient,
  persistTransactionBundle,
  readInBatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Duration, Effect, Option } from 'effect'

import * as WriteFailure from './write-failure.ts'

/**
 * What a write sends: the `resources` of one transaction, and
 * `derivedLiteralsCreated`, the literal references of those it creates
 * under a derived id (`ImportWrite.Type`'s `Ready`).
 */
interface Write {
  readonly resources: readonly FhirResourceWithId[]
  readonly derivedLiteralsCreated: readonly string[]
}

/**
 * A thing for the Writing machine to do. `WriteResources`: send `resources`
 * as one transaction, unless the server holds a record under one of
 * `derivedLiteralsCreated`.
 */
type SideEffect = Data.TaggedEnum<{
  WriteResources: Write
}>

/** A write sent as one transaction. */
type WriteResources = Data.TaggedEnum.Value<SideEffect, 'WriteResources'>

const SideEffect = Data.taggedEnum<SideEffect>()

/**
 * The write's answer. Each names the write it answers in `answers`.
 *
 * - `ResourcesWereWritten`: the server accepted every entry.
 * - `WritingResourcesFailed`: the write did not end in an import, for
 *   `failure`.
 */
type Event = Data.TaggedEnum<{
  ResourcesWereWritten: { readonly answers: WriteResources }
  WritingResourcesFailed: { readonly answers: WriteResources; readonly failure: WriteFailure.Type }
}>

const Event = Data.taggedEnum<Event>()

/** The Writing machine's state: the write it waits on. */
interface State {
  readonly waitingOn: WriteResources
}

/** What the Writing machine's apply gives the import: it is unchanged, finishes, or fails with why. */
type Outcome = Machine.Outcome<State, SideEffect, void, WriteFailure.Type>

/** The Writing machine started writing `write`, and the write to run. */
const startWritingResources = ({
  resources,
  derivedLiteralsCreated,
}: Write): Machine.Transition<State, SideEffect> => {
  const writeResources = SideEffect.WriteResources({ resources, derivedLiteralsCreated })
  return { destination: { waitingOn: writeResources }, sideEffects: [writeResources] }
}

/** The resources were written: finish. */
const applyResourcesWereWritten = (_applying: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'ResourcesWereWritten'>
}): Outcome => Machine.Outcome.Finished({ handedOn: undefined })

/** The resources were not written: fail with why. */
const applyWritingResourcesFailed = ({
  event,
}: {
  readonly state: State
  readonly event: Data.TaggedEnum.Value<Event, 'WritingResourcesFailed'>
}): Outcome => Machine.Outcome.Failed({ failure: event.failure })

/**
 * `state` after `event`: finished when the resources were written, failed
 * with why when they were not.
 *
 * An event is taken only when it answers the very write `state` waits on,
 * compared by reference. Any other event changes nothing.
 */
// oxlint-disable no-shadow -- each match case's `event` is the outer one, narrowed
const apply = ({ state, event }: { readonly state: State; readonly event: Event }): Outcome =>
  event.answers !== state.waitingOn
    ? Machine.Outcome.Unchanged()
    : Event.$match(event, {
        ResourcesWereWritten: (event) => applyResourcesWereWritten({ state, event }),
        WritingResourcesFailed: (event) => applyWritingResourcesFailed({ state, event }),
      })
// oxlint-enable no-shadow

/**
 * The answer to `writeResources` when it failed or never ran:
 * `WritingResourcesFailed` as `Unanswered`, since the write may have
 * landed. The handler answers its own failure with it.
 */
const failedAnswerTo = (writeResources: WriteResources): Event =>
  Event.WritingResourcesFailed({ answers: writeResources, failure: WriteFailure.Unanswered() })

/**
 * How long a write's transaction may run before it is given up as `Unanswered`.
 *
 * @remarks
 * A write is one transaction, which the server may take minutes to commit
 * for a big plan. A write given up may still commit, and the reviewer is
 * then told it is not known whether the records were imported, so the limit
 * is generous: ten minutes is well past a big transaction on a slow server,
 * so only a server that has stopped answering reaches it.
 */
const WRITING_RESOURCES_TIME_LIMIT = Duration.minutes(10)

/**
 * How long the read before a write may run before the write is given up
 * as `NotSent`: one batch of reads, given as long as Find on server's reads
 * are (`PLANNING_BATCH_TIME_LIMIT`).
 */
const READING_LITERALS_CREATED_TIME_LIMIT = Duration.minutes(5)

/**
 * Those of `derivedLiteralsCreated` the server holds a record under, in their
 * order, from one batch of reads (`readInBatch`); nothing is read for none.
 */
const literalsAlreadyStoredAmong = (
  derivedLiteralsCreated: readonly string[]
): Effect.Effect<
  readonly string[],
  BatchSubmitFailure | BatchReadFailure,
  FhirR4ResourcesHttpApiClient
> =>
  Arr.isNonEmptyReadonlyArray(derivedLiteralsCreated)
    ? Effect.map(readInBatch(derivedLiteralsCreated), (storedIfAny) =>
        Arr.zip(derivedLiteralsCreated, storedIfAny).flatMap(([literal, stored]) =>
          Option.isSome(stored) ? [literal] : []
        )
      )
    : Effect.succeed([])

/**
 * The answer to `writeResources` once nothing it creates is stored: its
 * resources sent as one transaction (`persistTransactionBundle`).
 * `ResourcesWereWritten` when the server accepted every entry. Else
 * `WritingResourcesFailed`, with why (`WriteFailure.fromOutcomes`).
 *
 * @remarks
 * It never fails. A defect, an interruption raised inside the run, or a
 * run that outlasts {@link WRITING_RESOURCES_TIME_LIMIT} is logged and
 * answered as `Unanswered` ({@link failedAnswerTo}): the write may have
 * landed.
 */
const sendAsOneTransaction = (
  writeResources: WriteResources
): Effect.Effect<Event, never, FhirR4ResourcesHttpApiClient> =>
  persistTransactionBundle(writeResources.resources).pipe(
    Effect.map((outcomes) =>
      Option.match(WriteFailure.fromOutcomes(outcomes), {
        onNone: () => Event.ResourcesWereWritten({ answers: writeResources }),
        onSome: (failure) => Event.WritingResourcesFailed({ answers: writeResources, failure }),
      })
    ),
    Effect.timeout(WRITING_RESOURCES_TIME_LIMIT),
    Effect.catchAllCause((cause) =>
      Effect.as(
        Effect.logError('The import plan could not be written', cause),
        failedAnswerTo(writeResources)
      )
    )
  )

/**
 * The answer to `writeResources`. When the server holds a record under a
 * literal it creates ({@link literalsAlreadyStoredAmong}), nothing is sent
 * and it is `WritingResourcesFailed` as `WouldReplaceStoredRecords`, naming
 * them; else the resources are sent ({@link sendAsOneTransaction}). Why it
 * reads first, and what the read does not close, is the Write step's rule
 * in the importer's Pipeline Explanation.
 *
 * @remarks
 * It never fails. Nothing has been sent while it reads, so a read that
 * fails, dies, is interrupted from inside or outlasts
 * {@link READING_LITERALS_CREATED_TIME_LIMIT} is logged and answered as
 * `NotSent`. From the send on, what goes wrong is `Unanswered`
 * ({@link sendAsOneTransaction}). A run interrupted from outside answers
 * nothing.
 */
const handleWriteResourcesSideEffect = (
  writeResources: WriteResources
): Effect.Effect<Event, never, FhirR4ResourcesHttpApiClient> =>
  literalsAlreadyStoredAmong(writeResources.derivedLiteralsCreated).pipe(
    Effect.timeout(READING_LITERALS_CREATED_TIME_LIMIT),
    Effect.matchCauseEffect({
      onFailure: (cause) =>
        Effect.as(
          Effect.logError('The records the import plan creates could not be read', cause),
          Event.WritingResourcesFailed({
            answers: writeResources,
            failure: WriteFailure.NotSent(),
          })
        ),
      onSuccess: (literalsAlreadyStored) =>
        Arr.isNonEmptyReadonlyArray(literalsAlreadyStored)
          ? Effect.succeed(
              Event.WritingResourcesFailed({
                answers: writeResources,
                failure: WriteFailure.WouldReplaceStoredRecords({
                  literalReferences: literalsAlreadyStored,
                }),
              })
            )
          : sendAsOneTransaction(writeResources),
    })
  )

export {
  apply,
  Event,
  failedAnswerTo,
  handleWriteResourcesSideEffect,
  READING_LITERALS_CREATED_TIME_LIMIT,
  SideEffect,
  startWritingResources,
  WRITING_RESOURCES_TIME_LIMIT,
}
export type { State, Write, WriteResources }
