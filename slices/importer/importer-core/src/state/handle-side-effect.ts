/**
 * The handler of an import's side effects: each run by its machine's
 * handler, its answer an `ImportEvent`. Beside it, the answer to a side
 * effect that failed or never ran.
 *
 * @packageDocumentation
 */
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import { Effect } from 'effect'

import * as PlanningMachine from '../phases/planning-machine.ts'
import * as WritingMachine from '../phases/writing-machine.ts'
import * as ImportEvent from './import-event.ts'
import * as ImportSideEffect from './import-side-effect.ts'

/**
 * The event that answers `sideEffect`, from its machine's handler.
 *
 * @remarks
 * It never fails. Each handler logs a failure and answers with the side
 * effect's failed answer ({@link failedAnswerTo}).
 *
 * @param environment - The formats to read with and the matcher to match with
 * @param sideEffect - The side effect to run
 */
const handleSideEffect = <E, R>(
  environment: PlanningMachine.Environment<E, R>,
  sideEffect: ImportSideEffect.Type
): Effect.Effect<ImportEvent.Type, never, R | FhirR4ResourcesHttpApiClient> =>
  ImportSideEffect.match(sideEffect, {
    Planning: ({ sideEffect: planning }) =>
      Effect.map(PlanningMachine.handleSideEffect(environment, planning), (event) =>
        ImportEvent.Planning({ event })
      ),
    Writing: ({ sideEffect: writing }) =>
      Effect.map(WritingMachine.handleWriteSideEffect(writing), (event) =>
        ImportEvent.Writing({ event })
      ),
  })

/**
 * The event that answers `sideEffect` when it failed or never ran, as its
 * machine says: a read, a read again or a match failed, or the write not
 * written as `Unanswered`.
 *
 * @remarks
 * A page that runs a side effect through a runner of its own answers with
 * this when the runner did not run it.
 */
const failedAnswerTo = (sideEffect: ImportSideEffect.Type): ImportEvent.Type =>
  ImportSideEffect.match(sideEffect, {
    Planning: ({ sideEffect: planning }) =>
      ImportEvent.Planning({ event: PlanningMachine.failedAnswerTo(planning) }),
    Writing: ({ sideEffect: writing }) =>
      ImportEvent.Writing({ event: WritingMachine.failedAnswerTo(writing) }),
  })

export { failedAnswerTo, handleSideEffect }
