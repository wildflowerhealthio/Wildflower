import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { LoggingLayerTest } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, Exit, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { storedTyra } from '../pipeline/plan/import-plan.test-helpers.ts'
import { ANSWERS_AT_ONCE, exitAgainst } from '../pipeline/plan/plan-import.test-helpers.ts'
import { outcomeOf } from '../pipeline/plan/planned-batch.test-helpers.ts'
import * as WritingPhase from './writing-phase.ts'

/**
 * Covers Writing: how it starts, its apply event by event, and its handler
 * against an in-memory server: a write accepted, refused, or with no
 * readable answer, and an interrupted one logged and answered as
 * unanswered.
 */

const { Event, SideEffect } = WritingPhase

/** Writing started on Tyra. */
const STARTED = WritingPhase.start([storedTyra])

/** The write of Tyra. */
const WRITE = STARTED.state.waitingOn

/** A refusal of the write. */
const REFUSED = Option.getOrThrow(WriteFailure.fromOutcomes([outcomeOf('400 Bad Request', false)]))

describe('WritingPhase.start', () => {
  it('should wait on the write of the resources, giving that write', () => {
    // Arrange / Act
    const { state, sideEffects } = WritingPhase.start([storedTyra])

    // Assert
    expect({ state, sideEffects, waitsOnWhatItGave: state.waitingOn === sideEffects[0] }).toEqual({
      state: { waitingOn: SideEffect.Write({ resources: [storedTyra] }) },
      sideEffects: [SideEffect.Write({ resources: [storedTyra] })],
      waitsOnWhatItGave: true,
    })
  })
})

describe('WritingPhase.apply', () => {
  it('should finish when its write was written, and fail with why when it was not', () => {
    // Act
    const outcomes = [
      WritingPhase.apply(STARTED.state, Event.Written({ answers: WRITE })),
      WritingPhase.apply(STARTED.state, Event.NotWritten({ answers: WRITE, failure: REFUSED })),
      WritingPhase.apply(
        STARTED.state,
        Event.NotWritten({ answers: WRITE, failure: WriteFailure.Unanswered() })
      ),
    ]

    // Assert
    expect(outcomes).toEqual([
      Machine.Outcome.Finished({ handedOn: undefined }),
      Machine.Outcome.Failed({ failure: REFUSED }),
      Machine.Outcome.Failed({ failure: WriteFailure.Unanswered() }),
    ])
  })

  it('should change nothing for the answer to a write it does not wait on, though equal to the one it does', () => {
    // Arrange
    const other = SideEffect.Write({ resources: [storedTyra] })

    // Act
    const outcomes = [
      WritingPhase.apply(STARTED.state, Event.Written({ answers: other })),
      WritingPhase.apply(STARTED.state, Event.NotWritten({ answers: other, failure: REFUSED })),
    ]

    // Assert
    expect({
      equal: other,
      unchanged: outcomes.map(
        (outcome) =>
          outcome._tag === 'Continues' &&
          outcome.state === STARTED.state &&
          outcome.sideEffects.length === 0
      ),
    }).toEqual({ equal: WRITE, unchanged: [true, true] })
  })
})

describe('WritingPhase.failedAnswerTo', () => {
  it('should answer the write NotWritten as Unanswered, answering that very write', () => {
    // Act
    const answer = WritingPhase.failedAnswerTo(WRITE)

    // Assert
    expect({ answer, answersThatVeryWrite: answer.answers === WRITE }).toEqual({
      answer: Event.NotWritten({ answers: WRITE, failure: WriteFailure.Unanswered() }),
      answersThatVeryWrite: true,
    })
  })
})

describe('WritingPhase.handleWriteSideEffect', () => {
  it('should send the write as one transaction and answer Written when every entry is accepted', async () => {
    // Arrange / Act
    const { exit, requests } = await exitAgainst(
      WritingPhase.handleWriteSideEffect(WRITE),
      [storedTyra],
      ANSWERS_AT_ONCE
    )

    // Assert
    expect({
      exit,
      answers: Exit.match(exit, {
        onFailure: () => false,
        onSuccess: (answer) => answer.answers === WRITE,
      }),
      requests,
    }).toEqual({
      exit: Exit.succeed(Event.Written({ answers: WRITE })),
      answers: true,
      requests: ['read Patient/p-1'],
    })
  })

  it('should answer NotWritten with the refusal when the server refuses the write', async () => {
    // Arrange / Act
    const { exit } = await exitAgainst(WritingPhase.handleWriteSideEffect(WRITE), [storedTyra], {
      refuses: Option.some('read'),
      beforeAnswering: () => Effect.void,
    })

    // Assert
    expect(
      Exit.map(exit, (answer) =>
        answer._tag === 'NotWritten'
          ? {
              failure: answer.failure._tag,
              ok:
                answer.failure._tag === 'Refused'
                  ? answer.failure.outcomes.map(({ ok }) => ok)
                  : [],
            }
          : answer._tag
      )
    ).toEqual(Exit.succeed({ failure: 'Refused', ok: [false] }))
  })

  it('should answer NotWritten as Unanswered when no readable answer comes back', async () => {
    // Arrange / Act
    const { exit } = await exitAgainst(WritingPhase.handleWriteSideEffect(WRITE), [storedTyra], {
      refuses: Option.none(),
      beforeAnswering: () => Effect.dieMessage('the line dropped'),
    })

    // Assert
    expect(
      Exit.map(exit, (answer) => (answer._tag === 'NotWritten' ? answer.failure._tag : answer._tag))
    ).toEqual(Exit.succeed('Unanswered'))
  })

  it('should log and answer as Unanswered a write that is interrupted', async () => {
    // Arrange
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const { exit } = await exitAgainst(
      WritingPhase.handleWriteSideEffect(WRITE).pipe(Effect.provide(layer)),
      [storedTyra],
      { refuses: Option.none(), beforeAnswering: () => Effect.interrupt }
    )

    // Assert
    expect({
      exit,
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      exit: Exit.succeed(Event.NotWritten({ answers: WRITE, failure: WriteFailure.Unanswered() })),
      logs: ['ERROR The import plan could not be written'],
    })
  })
})
