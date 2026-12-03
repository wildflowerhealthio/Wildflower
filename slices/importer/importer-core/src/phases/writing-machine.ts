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

/** A thing for the Writing machine to do. `WriteResources`: send `resources` as one transaction. */
type SideEffect = Data.TaggedEnum<{
  WriteResources: { readonly resources: readonly FhirResourceWithId[] }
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

/** The Writing machine started writing `resources`, and the write to run. */
const startWritingResources = (
  resources: readonly FhirResourceWithId[]
): Machine.Transition<State, SideEffect> => {
  const writeResources = SideEffect.WriteResources({ resources })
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
 * The answer to `writeResources`: its resources sent as one transaction
 * (`persistTransactionBundle`). `ResourcesWereWritten` when the server
 * accepted every entry. Else `WritingResourcesFailed`, with why
 * (`WriteFailure.fromOutcomes`).
 *
 * @remarks
 * It never fails. A failure, a defect or an interruption raised inside
 * the run is logged with `Effect.logError` and answered
 * `WritingResourcesFailed` as `Unanswered`: the write may have landed. A
 * run interrupted from outside answers nothing.
 */
const handleWriteResourcesSideEffect = (
  writeResources: WriteResources
): Effect.Effect<Event, never, FhirR4ResourcesHttpApiClient> =>
  persistTransactionBundle(writeResources.resources).pipe(
    Effect.map((outcomes) =>
      Option.match(WriteFailure.fromOutcomes(outcomes), {
        onNone: () => Event.ResourcesWereWritten({ answers: writeResources }),
        onSome: (failure) => Event.WritingResourcesFailed({ answers: writeResources, failure }),
      })
    ),
    Effect.catchAllCause((cause) =>
      Effect.as(
        Effect.logError('The import plan could not be written', cause),
        failedAnswerTo(writeResources)
      )
    )
  )

export {
  apply,
  Event,
  failedAnswerTo,
  handleWriteResourcesSideEffect,
  SideEffect,
  startWritingResources,
}
export type { State, WriteResources }
