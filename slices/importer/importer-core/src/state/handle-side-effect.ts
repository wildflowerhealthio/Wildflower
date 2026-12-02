/**
 * The handler of an import's side effects: each run by its phase's
 * handler, its answer an `ImportEvent`.
 *
 * @packageDocumentation
 */
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import { Effect } from 'effect'

import * as PlanningPhase from '../phases/planning-phase.ts'
import * as WritingPhase from '../phases/writing-phase.ts'
import * as ImportEvent from './import-event.ts'
import * as ImportSideEffect from './import-side-effect.ts'

/**
 * The event that answers `sideEffect`, from its phase's handler.
 *
 * @remarks
 * It never fails. Each handler logs a failure and answers with the side
 * effect's failed event.
 *
 * @param environment - The formats to read with and the matcher to match with
 * @param sideEffect - The side effect to run
 */
const handleSideEffect = <E, R>(
  environment: PlanningPhase.Environment<E, R>,
  sideEffect: ImportSideEffect.Type
): Effect.Effect<ImportEvent.Type, never, R | FhirR4ResourcesHttpApiClient> =>
  ImportSideEffect.match(sideEffect, {
    Planning: ({ sideEffect: planning }) =>
      Effect.map(PlanningPhase.handleSideEffect(environment, planning), (event) =>
        ImportEvent.Planning({ event })
      ),
    Writing: ({ sideEffect: writing }) =>
      Effect.map(WritingPhase.handleWriteSideEffect(writing), (event) =>
        ImportEvent.Writing({ event })
      ),
  })

export { handleSideEffect }
