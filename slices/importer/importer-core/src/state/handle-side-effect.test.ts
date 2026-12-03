import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ReviewMachine from '../phases/review-machine.ts'
import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { apply } from './apply.ts'
import { failedAnswerTo } from './handle-side-effect.ts'
import { Event } from './import-event.ts'
import { foldOf, PICKS, reviewing } from './import-state.test-helpers.ts'
import { Phase } from './import-state.ts'

/**
 * Covers the answer to a side effect that failed or never ran, as the
 * import takes it: a read ends the import at Failed, and a write takes the
 * planned batch back under review with the write unanswered.
 */

describe('failedAnswerTo', () => {
  it('should end the import at Failed for the read it gave', () => {
    // Arrange
    const { destination: planning, sideEffects: planningSideEffects } = apply({
      state: foldOf([]),
      event: Event.FilesPicked({ picks: PICKS }),
    })

    // Act
    const answered = planningSideEffects.reduce(
      (state, sideEffect) => apply({ state, event: failedAnswerTo(sideEffect) }).destination,
      planning
    )

    // Assert
    expect({
      given: planningSideEffects.map(({ sideEffect }) => sideEffect._tag),
      phase: answered.phase,
    }).toEqual({ given: ['ReadFiles'], phase: Phase.Failed() })
  })

  it('should take the planned batch back under review, the write unanswered, for the write it gave', () => {
    // Arrange
    const asked = apply({
      state: reviewing(),
      event: Event.ReviewMachine({ event: ReviewMachine.Event.ImportAsked() }),
    })

    // Act
    const answered = asked.sideEffects.reduce(
      (state, sideEffect) => apply({ state, event: failedAnswerTo(sideEffect) }).destination,
      asked.destination
    )

    // Assert
    expect({
      given: asked.sideEffects.map(({ sideEffect }) => sideEffect._tag),
      phase: answered.phase._tag,
      lastWriteFailure:
        answered.phase._tag === 'Reviewing' ? answered.phase.lastWriteFailure : Option.none(),
    }).toEqual({
      given: ['WriteResources'],
      phase: 'Reviewing',
      lastWriteFailure: Option.some(WriteFailure.Unanswered()),
    })
  })
})
