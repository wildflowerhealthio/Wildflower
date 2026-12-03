import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { LoggingLayerTest } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, Exit, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { storedTyra } from '../pipeline/plan/import-plan.test-helpers.ts'
import { ANSWERS_AT_ONCE, exitAgainst } from '../pipeline/plan/plan-import.test-helpers.ts'
import { outcomeOf } from '../pipeline/plan/planned-batch.test-helpers.ts'
import * as WritingMachine from './writing-machine.ts'

/**
 * Covers the Writing machine: how it starts, its apply event by event, and
 * its handler against an in-memory server: a write accepted, refused, or
 * with no readable answer, and an interrupted one logged and answered as
 * unanswered.
 */

const { Event, SideEffect } = WritingMachine

/** The Writing machine waiting on the write of Tyra, as it starts. */
const { destination: WAITING_ON_WRITE } = WritingMachine.startWritingResources([storedTyra])

/** The write of Tyra. */
const WRITE = WAITING_ON_WRITE.waitingOn

/** A refusal of the write. */
const REFUSED = Option.getOrThrow(WriteFailure.fromOutcomes([outcomeOf('400 Bad Request', false)]))

describe('WritingMachine.startWritingResources', () => {
  it('should wait on the write of the resources, giving that write', () => {
    // Arrange / Act
    const { destination, sideEffects } = WritingMachine.startWritingResources([storedTyra])

    // Assert
    expect({
      destination,
      sideEffects,
      waitsOnWhatItGave: destination.waitingOn === sideEffects[0],
    }).toEqual({
      destination: { waitingOn: SideEffect.WriteResources({ resources: [storedTyra] }) },
      sideEffects: [SideEffect.WriteResources({ resources: [storedTyra] })],
      waitsOnWhatItGave: true,
    })
  })
})

describe('WritingMachine.apply', () => {
  it('should finish when its resources were written, and fail with why when they were not', () => {
    // Act
    const outcomes = [
      WritingMachine.apply({
        state: WAITING_ON_WRITE,
        event: Event.ResourcesWereWritten({ answers: WRITE }),
      }),
      WritingMachine.apply({
        state: WAITING_ON_WRITE,
        event: Event.WritingResourcesFailed({ answers: WRITE, failure: REFUSED }),
      }),
      WritingMachine.apply({
        state: WAITING_ON_WRITE,
        event: Event.WritingResourcesFailed({ answers: WRITE, failure: WriteFailure.Unanswered() }),
      }),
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
    const other = SideEffect.WriteResources({ resources: [storedTyra] })

    // Act
    const outcomes = [
      WritingMachine.apply({
        state: WAITING_ON_WRITE,
        event: Event.ResourcesWereWritten({ answers: other }),
      }),
      WritingMachine.apply({
        state: WAITING_ON_WRITE,
        event: Event.WritingResourcesFailed({ answers: other, failure: REFUSED }),
      }),
    ]

    // Assert
    expect({ equal: other, outcomes }).toEqual({
      equal: WRITE,
      outcomes: [Machine.Outcome.Unchanged(), Machine.Outcome.Unchanged()],
    })
  })
})

describe('WritingMachine.failedAnswerTo', () => {
  it('should answer the write WritingResourcesFailed as Unanswered, answering that very write', () => {
    // Act
    const answer = WritingMachine.failedAnswerTo(WRITE)

    // Assert
    expect({ answer, answersThatVeryWrite: answer.answers === WRITE }).toEqual({
      answer: Event.WritingResourcesFailed({ answers: WRITE, failure: WriteFailure.Unanswered() }),
      answersThatVeryWrite: true,
    })
  })
})

describe('WritingMachine.handleWriteResourcesSideEffect', () => {
  it('should send the write as one transaction and answer ResourcesWereWritten when every entry is accepted', async () => {
    // Arrange / Act
    const { exit, requests } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(WRITE),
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
      exit: Exit.succeed(Event.ResourcesWereWritten({ answers: WRITE })),
      answers: true,
      requests: ['read Patient/p-1'],
    })
  })

  it('should answer WritingResourcesFailed with the refusal when the server refuses the write', async () => {
    // Arrange / Act
    const { exit } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(WRITE),
      [storedTyra],
      {
        refuses: Option.some('read'),
        beforeAnswering: () => Effect.void,
      }
    )

    // Assert
    expect(
      Exit.map(exit, (answer) =>
        answer._tag === 'WritingResourcesFailed'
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

  it('should answer WritingResourcesFailed as Unanswered when no readable answer comes back', async () => {
    // Arrange / Act
    const { exit } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(WRITE),
      [storedTyra],
      {
        refuses: Option.none(),
        beforeAnswering: () => Effect.dieMessage('the line dropped'),
      }
    )

    // Assert
    expect(
      Exit.map(exit, (answer) =>
        answer._tag === 'WritingResourcesFailed' ? answer.failure._tag : answer._tag
      )
    ).toEqual(Exit.succeed('Unanswered'))
  })

  it('should log and answer as Unanswered a write that is interrupted', async () => {
    // Arrange
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const { exit } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(WRITE).pipe(Effect.provide(layer)),
      [storedTyra],
      { refuses: Option.none(), beforeAnswering: () => Effect.interrupt }
    )

    // Assert
    expect({
      exit,
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      exit: Exit.succeed(
        Event.WritingResourcesFailed({ answers: WRITE, failure: WriteFailure.Unanswered() })
      ),
      logs: ['ERROR The import plan could not be written'],
    })
  })
})
