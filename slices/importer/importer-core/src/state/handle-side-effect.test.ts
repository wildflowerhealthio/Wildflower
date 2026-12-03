import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ReviewMachine from '../phases/review-machine.ts'
import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { failedAnswerTo } from './handle-side-effect.ts'
import * as ImportEvent from './import-event.ts'
import { foldOf, PICKS, reviewing } from './import-state.test-helpers.ts'
import * as ImportState from './import-state.ts'

/**
 * Covers the answer to a side effect that failed or never ran, as the
 * import takes it: a read ends the import at Failed, and a write takes the
 * planned batch back under review with the write unanswered.
 */

describe('failedAnswerTo', () => {
  it('should end the import at Failed for the read it gave', () => {
    // Arrange
    const started = ImportState.apply(foldOf([]), ImportEvent.FilesPicked({ picks: PICKS }))

    // Act
    const answered = started.sideEffects.reduce(
      (state, sideEffect) => ImportState.apply(state, failedAnswerTo(sideEffect)).state,
      started.state
    )

    // Assert
    expect({
      given: started.sideEffects.map(({ sideEffect }) => sideEffect._tag),
      phase: answered.phase,
    }).toEqual({ given: ['Read'], phase: ImportState.Phase.Failed() })
  })

  it('should take the planned batch back under review, the write unanswered, for the write it gave', () => {
    // Arrange
    const asked = ImportState.apply(
      reviewing(),
      ImportEvent.Review({ event: ReviewMachine.Event.ImportAsked() })
    )

    // Act
    const answered = asked.sideEffects.reduce(
      (state, sideEffect) => ImportState.apply(state, failedAnswerTo(sideEffect)).state,
      asked.state
    )

    // Assert
    expect({
      given: asked.sideEffects.map(({ sideEffect }) => sideEffect._tag),
      phase: answered.phase._tag,
      lastWriteFailure:
        answered.phase._tag === 'Reviewing' ? answered.phase.lastWriteFailure : Option.none(),
    }).toEqual({
      given: ['Write'],
      phase: 'Reviewing',
      lastWriteFailure: Option.some(WriteFailure.Unanswered()),
    })
  })
})
