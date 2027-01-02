import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { LoggingLayerTest } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, Exit, Fiber, Option, TestClock, TestContext } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'

import { storedBrown, storedTyra } from '../testing/import-plan.test-helpers.ts'
import { ANSWERS_AT_ONCE, exitAgainst } from '../testing/plan-import.test-helpers.ts'
import { outcomeOf } from '../testing/planned-batch.test-helpers.ts'
import * as WriteFailure from './write-failure.ts'
import * as WritingMachine from './writing-machine.ts'

/**
 * Covers the Writing machine: how it starts, its apply event by event, and
 * its handler against an in-memory server: a write accepted, refused, or
 * with no readable answer, an interrupted one and one that outlasts its
 * time limit logged and answered as unanswered, and a read before the
 * write that fails, dies or outlasts its own limit answered as not sent.
 */

const { Event, SideEffect } = WritingMachine

/** The Writing machine waiting on the write of Tyra, as it starts. */
const { destination: WAITING_ON_WRITE } = WritingMachine.startWritingResources({
  resources: [storedTyra],
  derivedLiteralsCreated: [],
})

/** The write of Tyra. */
const WRITE = WAITING_ON_WRITE.waitingOn

/** A refusal of the write. */
const REFUSED = Option.getOrThrow(WriteFailure.fromOutcomes([outcomeOf('400 Bad Request', false)]))

describe('WritingMachine.startWritingResources', () => {
  it('should wait on the write of the resources, giving that write', () => {
    // Arrange / Act
    const { destination, sideEffects } = WritingMachine.startWritingResources({
      resources: [storedTyra],
      derivedLiteralsCreated: [],
    })

    // Assert
    expect({
      destination,
      sideEffects,
      waitsOnWhatItGave: destination.waitingOn === sideEffects[0],
    }).toEqual({
      destination: {
        waitingOn: SideEffect.WriteResources({
          resources: [storedTyra],
          derivedLiteralsCreated: [],
        }),
      },
      sideEffects: [
        SideEffect.WriteResources({ resources: [storedTyra], derivedLiteralsCreated: [] }),
      ],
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
    const other = SideEffect.WriteResources({ resources: [storedTyra], derivedLiteralsCreated: [] })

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
      requests: ['transaction PUT Patient/p-1'],
    })
  })

  it('should read the literals the write creates, then send it, when the server holds nothing under any of them', async () => {
    // Arrange — Tyra saved as new under an id the server holds nothing under
    const write = SideEffect.WriteResources({
      resources: [storedTyra],
      derivedLiteralsCreated: [literalReferenceOf(storedTyra)],
    })

    // Act
    const { exit, requests } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(write),
      [],
      ANSWERS_AT_ONCE
    )

    // Assert
    expect({ exit, requests }).toEqual({
      exit: Exit.succeed(Event.ResourcesWereWritten({ answers: write })),
      requests: ['read Patient/p-1', 'transaction PUT Patient/p-1'],
    })
  })

  it('should send nothing and answer WritingResourcesFailed as WouldReplaceStoredRecords, naming them, when the server holds a record under a literal the write creates', async () => {
    // Arrange — Tyra and Dr. Brown saved as new; the server now holds a record under Tyra's id
    const write = SideEffect.WriteResources({
      resources: [storedTyra, storedBrown],
      derivedLiteralsCreated: [literalReferenceOf(storedTyra), literalReferenceOf(storedBrown)],
    })

    // Act
    const { exit, requests } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(write),
      [storedTyra],
      ANSWERS_AT_ONCE
    )

    // Assert
    expect({ exit, requests }).toEqual({
      exit: Exit.succeed(
        Event.WritingResourcesFailed({
          answers: write,
          failure: WriteFailure.WouldReplaceStoredRecords({
            literalReferences: [literalReferenceOf(storedTyra)],
          }),
        })
      ),
      requests: [`read ${literalReferenceOf(storedTyra)}, ${literalReferenceOf(storedBrown)}`],
    })
  })

  it('should send nothing and answer WritingResourcesFailed as NotSent when the read of the literals the write creates fails', async () => {
    // Arrange
    const { layer, logSink } = LoggingLayerTest.make()
    const write = SideEffect.WriteResources({
      resources: [storedTyra],
      derivedLiteralsCreated: [literalReferenceOf(storedTyra)],
    })

    // Act
    const { exit, requests } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(write).pipe(Effect.provide(layer)),
      [],
      { ...ANSWERS_AT_ONCE, refuses: Option.some({ kind: 'read', status: 500 }) }
    )

    // Assert
    expect({
      exit,
      requests,
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      exit: Exit.succeed(
        Event.WritingResourcesFailed({ answers: write, failure: WriteFailure.NotSent() })
      ),
      requests: ['read Patient/p-1'],
      logs: ['ERROR The records the import plan creates could not be read'],
    })
  })

  it('should log and answer as NotSent, sending no write, when the read of the literals the write creates dies', async () => {
    // Arrange
    const { layer, logSink } = LoggingLayerTest.make()
    const write = SideEffect.WriteResources({
      resources: [storedTyra],
      derivedLiteralsCreated: [literalReferenceOf(storedTyra)],
    })

    // Act
    const { exit, requests } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(write).pipe(Effect.provide(layer)),
      [],
      { ...ANSWERS_AT_ONCE, beforeAnswering: () => Effect.dieMessage('the line dropped') }
    )

    // Assert
    expect({
      exit,
      requests,
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      exit: Exit.succeed(
        Event.WritingResourcesFailed({ answers: write, failure: WriteFailure.NotSent() })
      ),
      requests: ['read Patient/p-1'],
      logs: ['ERROR The records the import plan creates could not be read'],
    })
  })

  it('should log and answer as NotSent, sending no write, when the read of the literals the write creates outlasts its time limit', async () => {
    // Arrange
    const { layer, logSink } = LoggingLayerTest.make()
    const write = SideEffect.WriteResources({
      resources: [storedTyra],
      derivedLiteralsCreated: [literalReferenceOf(storedTyra)],
    })

    // Act — the server never answers the read
    const { exit, requests } = await exitAgainst(
      Effect.gen(function* () {
        const running = yield* Effect.fork(WritingMachine.handleWriteResourcesSideEffect(write))
        yield* TestClock.adjust(WritingMachine.READING_LITERALS_CREATED_TIME_LIMIT)
        return yield* Fiber.join(running)
      }).pipe(Effect.provide(layer), Effect.provide(TestContext.TestContext)),
      [],
      { ...ANSWERS_AT_ONCE, beforeAnswering: () => Effect.never }
    )

    // Assert
    expect({
      exit,
      requests,
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      exit: Exit.succeed(
        Event.WritingResourcesFailed({ answers: write, failure: WriteFailure.NotSent() })
      ),
      requests: ['read Patient/p-1'],
      logs: ['ERROR The records the import plan creates could not be read'],
    })
  })

  it('should answer WritingResourcesFailed with the refusal when the server refuses the write', async () => {
    // Arrange / Act
    const { exit } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(WRITE),
      [storedTyra],
      { ...ANSWERS_AT_ONCE, refuses: Option.some({ kind: 'write', status: 400 }) }
    )

    // Assert
    expect(
      Exit.map(exit, (answer) =>
        answer._tag === 'WritingResourcesFailed'
          ? {
              failure: answer.failure._tag,
              statuses:
                answer.failure._tag === 'Refused'
                  ? answer.failure.outcomes.map(({ status, ok }) => `${status} ${ok}`)
                  : [],
            }
          : answer._tag
      )
    ).toEqual(Exit.succeed({ failure: 'Refused', statuses: ['400 Bad Request false'] }))
  })

  it.each([500, 502, 504])(
    'should answer WritingResourcesFailed as Unanswered when the write is answered with a %d',
    async (status) => {
      // Arrange / Act
      const { exit } = await exitAgainst(
        WritingMachine.handleWriteResourcesSideEffect(WRITE),
        [storedTyra],
        { ...ANSWERS_AT_ONCE, refuses: Option.some({ kind: 'write', status }) }
      )

      // Assert
      expect(exit).toEqual(
        Exit.succeed(
          Event.WritingResourcesFailed({ answers: WRITE, failure: WriteFailure.Unanswered() })
        )
      )
    }
  )

  it('should answer WritingResourcesFailed as NotSent, sending nothing, when a resource does not encode', async () => {
    // Arrange — FHIR forbids a blank string, so encode refuses Tyra's blank family name
    const blankFamily =
      storedTyra.resourceType === 'Patient'
        ? { ...storedTyra, name: storedTyra.name.map((name) => ({ ...name, family: '' })) }
        : storedTyra
    const write = SideEffect.WriteResources({
      resources: [blankFamily],
      derivedLiteralsCreated: [],
    })

    // Act
    const { exit, requests } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(write),
      [storedTyra],
      ANSWERS_AT_ONCE
    )

    // Assert
    expect({ exit, requests }).toEqual({
      exit: Exit.succeed(
        Event.WritingResourcesFailed({ answers: write, failure: WriteFailure.NotSent() })
      ),
      requests: [],
    })
  })

  it('should answer WritingResourcesFailed as Unanswered when no readable answer comes back', async () => {
    // Arrange / Act
    const { exit } = await exitAgainst(
      WritingMachine.handleWriteResourcesSideEffect(WRITE),
      [storedTyra],
      { ...ANSWERS_AT_ONCE, beforeAnswering: () => Effect.dieMessage('the line dropped') }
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
      { ...ANSWERS_AT_ONCE, beforeAnswering: () => Effect.interrupt }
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

  it('should log and answer as Unanswered a write that outlasts the writing time limit', async () => {
    // Arrange
    const { layer, logSink } = LoggingLayerTest.make()

    // Act — the server never answers the write
    const { exit } = await exitAgainst(
      Effect.gen(function* () {
        const running = yield* Effect.fork(WritingMachine.handleWriteResourcesSideEffect(WRITE))
        yield* TestClock.adjust(WritingMachine.WRITING_RESOURCES_TIME_LIMIT)
        return yield* Fiber.join(running)
      }).pipe(Effect.provide(layer), Effect.provide(TestContext.TestContext)),
      [storedTyra],
      { ...ANSWERS_AT_ONCE, beforeAnswering: () => Effect.never }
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
