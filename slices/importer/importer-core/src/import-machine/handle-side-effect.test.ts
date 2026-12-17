import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { PlanningFailure } from '../planning/index.ts'
import { ReviewMachine } from '../review/index.ts'
import { WriteFailure } from '../writing/index.ts'
import { apply } from './apply.ts'
import { failedAnswerTo } from './handle-side-effect.ts'
import { Event } from './import-event.ts'
import { foldOf, handledSideEffectsOf, PICKS, reviewing } from './import-state.test-helpers.ts'
import { State } from './import-state.ts'

/**
 * Covers the answer to a side effect that failed or never ran, as the
 * import takes it: a read ends the import at Failed, and a write takes the
 * planned batch back under review with the write unanswered.
 */

describe('failedAnswerTo', () => {
  it('should end the import at Failed for the read it gave', () => {
    // Arrange
    const picked = apply({ state: foldOf([]), event: Event.FilesPicked({ picks: PICKS }) })
    const planningSideEffects = handledSideEffectsOf(picked)

    // Act
    const answered = planningSideEffects.reduce(
      (state, sideEffect) => apply({ state, event: failedAnswerTo(sideEffect) }).destination,
      picked.destination
    )

    // Assert
    expect({
      given: planningSideEffects.map(({ sideEffect }) => sideEffect._tag),
      phase: answered,
    }).toEqual({
      given: ['ReadFiles'],
      phase: State.Failed({ failure: PlanningFailure.FilesNotRead() }),
    })
  })

  it('should take the planned batch back under review, the write unanswered, for the write it gave', () => {
    // Arrange
    const asked = apply({
      state: reviewing(),
      event: Event.ReviewMachine({ event: ReviewMachine.Event.WriteAsked() }),
    })

    // Act
    const writingSideEffects = handledSideEffectsOf(asked)
    const answered = writingSideEffects.reduce(
      (state, sideEffect) => apply({ state, event: failedAnswerTo(sideEffect) }).destination,
      asked.destination
    )

    // Assert
    expect({
      given: writingSideEffects.map(({ sideEffect }) => sideEffect._tag),
      phase: answered._tag,
      lastWriteFailure: answered._tag === 'Reviewing' ? answered.lastWriteFailure : Option.none(),
    }).toEqual({
      given: ['WriteResources'],
      phase: 'Reviewing',
      lastWriteFailure: Option.some(WriteFailure.Unanswered()),
    })
  })
})
