/**
 * The handler of an import's side effects: each run by its machine's
 * handler, its answer an `ImportMachine.Event`. Beside it, the answer to a side
 * effect that failed or never ran.
 *
 * @packageDocumentation
 */
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import { type DateTime, Effect } from 'effect'

import { PlanningMachine } from '../planning/index.ts'
import { WritingMachine } from '../writing/index.ts'
import { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'

/**
 * The event that answers `sideEffect`, from its machine's handler.
 *
 * @remarks
 * It never fails. Each handler logs a failure and answers with the side
 * effect's failed answer ({@link failedAnswerTo}), and so it answers a run
 * that outlasts its time limit.
 *
 * @param environment - The formats to read with and how candidates are found
 * @param sideEffect - The side effect to run
 */
const handleSideEffect = <E, R>(
  environment: PlanningMachine.Environment<E, R>,
  sideEffect: SideEffect
): Effect.Effect<Event, never, R | FhirR4ResourcesHttpApiClient | DateTime.CurrentTimeZone> =>
  SideEffect.$match(sideEffect, {
    PlanningMachine: ({ sideEffect: planningSideEffect }) =>
      Effect.map(PlanningMachine.handleSideEffect(environment, planningSideEffect), (event) =>
        Event.PlanningMachine({ event })
      ),
    WritingMachine: ({ sideEffect: writeResources }) =>
      Effect.map(WritingMachine.handleWriteResourcesSideEffect(writeResources), (event) =>
        Event.WritingMachine({ event })
      ),
  })

/**
 * The event that answers `sideEffect` when it failed or never ran, as its
 * machine says: reading the files or planning the batch failed, or
 * writing the resources failed as `Unanswered`.
 *
 * @remarks
 * A page that runs a side effect through a runner of its own answers with
 * this when the runner's run of it is rejected.
 */
const failedAnswerTo = (sideEffect: SideEffect): Event =>
  SideEffect.$match(sideEffect, {
    PlanningMachine: ({ sideEffect: planningSideEffect }) =>
      Event.PlanningMachine({ event: PlanningMachine.failedAnswerTo(planningSideEffect) }),
    WritingMachine: ({ sideEffect: writeResources }) =>
      Event.WritingMachine({ event: WritingMachine.failedAnswerTo(writeResources) }),
  })

export { failedAnswerTo, handleSideEffect }
