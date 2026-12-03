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
  type FhirR4ResourcesHttpApiClient,
  persistTransactionBundle,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Data, Effect, Option } from 'effect'

import * as WriteFailure from '../pipeline/8-write/write-failure.ts'

/** A thing for the Writing machine to do. `Write`: send `resources` as one transaction. */
type SideEffect = Data.TaggedEnum<{
  Write: { readonly resources: readonly FhirResourceWithId[] }
}>

/** A write sent as one transaction. */
type Write = Data.TaggedEnum.Value<SideEffect, 'Write'>

const SideEffect = Data.taggedEnum<SideEffect>()

/**
 * The write's answer. Each names the write it answers in `answers`.
 *
 * - `Written`: the server accepted every entry.
 * - `NotWritten`: the write did not end in an import, for `failure`.
 */
type Event = Data.TaggedEnum<{
  Written: { readonly answers: Write }
  NotWritten: { readonly answers: Write; readonly failure: WriteFailure.Type }
}>

const Event = Data.taggedEnum<Event>()

/** The Writing machine's state: the write it waits on. */
interface State {
  readonly waitingOn: Write
}

/** What the Writing machine's apply gives the import: it is unchanged, finishes, or fails with why. */
type Outcome = Machine.Outcome<State, SideEffect, void, WriteFailure.Type>

/** The Writing machine started on `resources`, and the write to run. */
const start = (resources: readonly FhirResourceWithId[]): Machine.Applied<State, SideEffect> => {
  const write = SideEffect.Write({ resources })
  return { state: { waitingOn: write }, sideEffects: [write] }
}

/**
 * `state` after `event`: finished when the write was written, failed with
 * why when it was not.
 *
 * An event is taken only when it answers the very write `state` waits on,
 * compared by reference. Any other event changes nothing.
 */
const apply = (state: State, event: Event): Outcome =>
  event.answers !== state.waitingOn
    ? Machine.Outcome.Unchanged()
    : Event.$match(event, {
        Written: () => Machine.Outcome.Finished({ handedOn: undefined }),
        NotWritten: ({ failure }) => Machine.Outcome.Failed({ failure }),
      })

/**
 * The answer to `sideEffect` when it failed or never ran: `NotWritten` as
 * `Unanswered`, since the write may have landed. The handler answers its
 * own failure with it.
 */
const failedAnswerTo = (sideEffect: Write): Event =>
  Event.NotWritten({ answers: sideEffect, failure: WriteFailure.Unanswered() })

/**
 * The answer to `sideEffect`: its resources sent as one transaction
 * (`persistTransactionBundle`). `Written` when the server accepted every
 * entry. Else `NotWritten`, with why (`WriteFailure.fromOutcomes`).
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption is logged with
 * `Effect.logError` and answered `NotWritten` as `Unanswered`: the write
 * may have landed.
 */
const handleWriteSideEffect = (
  sideEffect: Write
): Effect.Effect<Event, never, FhirR4ResourcesHttpApiClient> =>
  persistTransactionBundle(sideEffect.resources).pipe(
    Effect.map((outcomes) =>
      Option.match(WriteFailure.fromOutcomes(outcomes), {
        onNone: () => Event.Written({ answers: sideEffect }),
        onSome: (failure) => Event.NotWritten({ answers: sideEffect, failure }),
      })
    ),
    Effect.catchAllCause((cause) =>
      Effect.as(
        Effect.logError('The import plan could not be written', cause),
        failedAnswerTo(sideEffect)
      )
    )
  )

export { apply, Event, failedAnswerTo, handleWriteSideEffect, SideEffect, start }
export type { State, Write }
