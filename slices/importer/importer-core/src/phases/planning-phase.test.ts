import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { LoggingLayerTest } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Effect, Option, TestClock, TestContext } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { matchAgainstServer, type Matcher, noServer } from '../pipeline/5-match/matcher.ts'
import { planOf } from '../pipeline/7-resolve/resolve-plan.test-helpers.ts'
import { SAMPLE_COPIES, storedTyra, tyraA } from '../pipeline/plan/import-plan.test-helpers.ts'
import { runAgainst } from '../pipeline/plan/plan-import.test-helpers.ts'
import { planImport } from '../pipeline/plan/plan-import.ts'
import {
  BATCH,
  BATCH_READ_AGAIN,
  plannedBatchOf,
  READ_AT,
  SETTINGS_WITH_VANCOUVER,
} from '../pipeline/plan/planned-batch.test-helpers.ts'
import type { PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import {
  patientsPlannedIn,
  patientsReadIn,
  registry,
  registryDecodingAfter,
  REPORT_PICKS,
} from '../read/read-batch-copies.test-helpers.ts'
import { type BatchCopies, copiesOf } from '../read/read-batch-copies.ts'
import { defaultFormatSettings } from '../registry.ts'
import * as PlanningPhase from './planning-phase.ts'

/**
 * Covers Planning: how it starts, its apply event by event, and its
 * handlers over a fake registry (a LifeLabs report that reads a Patient
 * keyed by its time zone) and an in-memory server. An answer is taken only
 * when it answers the very side effect waited on.
 */

const { Event, SideEffect, State } = PlanningPhase

/** The sample copies as one format's batch. */
const SAMPLE_BATCH: BatchCopies = {
  formats: [{ format: 'har', files: [], copies: SAMPLE_COPIES, notes: [], unreadableFiles: [] }],
  unrecognizedFiles: [],
}

/** The read of the tests' pick under `settings`. */
const readOf = (settings = defaultFormatSettings): PlanningPhase.Read =>
  SideEffect.Read({ picks: REPORT_PICKS, settings })

/** The match of {@link SAMPLE_BATCH}, under the Vancouver settings, read at the tests' instant. */
const MATCH = SideEffect.Match({
  batchCopies: SAMPLE_BATCH,
  settings: SETTINGS_WITH_VANCOUVER,
  readAt: READ_AT,
})

/** Planning reading `read`. */
const readingOn = (read: PlanningPhase.Read | PlanningPhase.ReadAgain): PlanningPhase.State =>
  State.Reading({ waitingOn: read })

/** Planning matching `match`. */
const matchingOn = (match: PlanningPhase.Match): PlanningPhase.State =>
  State.Matching({ waitingOn: match })

/** The read again of {@link BATCH}'s LifeLabs files under the Vancouver settings, first read at the tests' instant. */
const READ_AGAIN = SideEffect.ReadAgain({
  batchCopies: BATCH,
  formats: ['lifelabs-pdf'],
  settings: SETTINGS_WITH_VANCOUVER,
  readAt: READ_AT,
})

/** The side effects an outcome gives, and the state it continues at; `None` for an outcome that does not continue. */
const continuing = (
  outcome: Machine.Outcome<PlanningPhase.State, PlanningPhase.SideEffect, PlannedBatch, unknown>
): Option.Option<Machine.Applied<PlanningPhase.State, PlanningPhase.SideEffect>> =>
  outcome._tag === 'Continues'
    ? Option.some({ state: outcome.state, sideEffects: outcome.sideEffects })
    : Option.none()

describe('PlanningPhase.fromPicks and again', () => {
  it('should start reading the picks under the settings it starts with, giving that read', () => {
    // Arrange / Act
    const { state, sideEffects } = PlanningPhase.fromPicks(SETTINGS_WITH_VANCOUVER, REPORT_PICKS)

    // Assert
    const read = SideEffect.Read({ picks: REPORT_PICKS, settings: SETTINGS_WITH_VANCOUVER })
    expect({ state, sideEffects, waitsOnWhatItGave: state.waitingOn === sideEffects[0] }).toEqual({
      state: State.Reading({ waitingOn: read }),
      sideEffects: [read],
      waitsOnWhatItGave: true,
    })
  })

  it('should start again reading the formats whose settings differ from those the batch was read under, keeping the instant it was first read', () => {
    // Arrange
    const plannedBatch = plannedBatchOf(planOf([tyraA]))

    // Act
    const changed = PlanningPhase.again(SETTINGS_WITH_VANCOUVER, plannedBatch)
    const unchanged = PlanningPhase.again(defaultFormatSettings, plannedBatch)

    // Assert
    const unchangedRead = SideEffect.ReadAgain({
      batchCopies: BATCH,
      formats: [],
      settings: defaultFormatSettings,
      readAt: READ_AT,
    })
    expect([changed, unchanged]).toEqual([
      { state: readingOn(READ_AGAIN), sideEffects: [READ_AGAIN] },
      { state: readingOn(unchangedRead), sideEffects: [unchangedRead] },
    ])
    expect(changed.state.waitingOn).toBe(changed.sideEffects[0])
  })
})

describe('PlanningPhase.apply', () => {
  it('should match the batch a read finished, under the read’s settings, at the instant the read started', () => {
    // Arrange
    const read = readOf(SETTINGS_WITH_VANCOUVER)

    // Act
    const outcome = PlanningPhase.apply(
      readingOn(read),
      Event.ReadFinished({ answers: read, batchCopies: BATCH, readAt: READ_AT })
    )

    // Assert
    const match = SideEffect.Match({
      batchCopies: BATCH,
      settings: SETTINGS_WITH_VANCOUVER,
      readAt: READ_AT,
    })
    expect(outcome).toEqual(
      Machine.Outcome.Continues({ state: matchingOn(match), sideEffects: [match] })
    )
    expect(
      Option.map(
        continuing(outcome),
        ({ state, sideEffects }) => state.waitingOn === sideEffects[0]
      )
    ).toEqual(Option.some(true))
  })

  it('should match the batch a read again finished under the read again’s own settings, at the instant the batch was first read', () => {
    // Act
    const outcome = PlanningPhase.apply(
      readingOn(READ_AGAIN),
      Event.ReadAgainFinished({ answers: READ_AGAIN, batchCopies: BATCH_READ_AGAIN })
    )

    // Assert
    const match = SideEffect.Match({
      batchCopies: BATCH_READ_AGAIN,
      settings: SETTINGS_WITH_VANCOUVER,
      readAt: READ_AT,
    })
    expect(outcome).toEqual(
      Machine.Outcome.Continues({ state: matchingOn(match), sideEffects: [match] })
    )
  })

  it('should hand on the planned batch a match finished: the batch, its settings and its instant as the match names them, and the plan', () => {
    // Arrange
    const plan = planOf([tyraA])

    // Act
    const outcome = PlanningPhase.apply(
      matchingOn(MATCH),
      Event.MatchFinished({ answers: MATCH, plan })
    )

    // Assert
    expect(outcome).toEqual(
      Machine.Outcome.Finished({
        handedOn: {
          batchCopies: SAMPLE_BATCH,
          settings: SETTINGS_WITH_VANCOUVER,
          readAt: READ_AT,
          plan,
        },
      })
    )
  })

  it('should fail with the side effect that failed: a read, a read again, or a match', () => {
    // Arrange
    const read = readOf()

    // Act
    const outcomes = [
      PlanningPhase.apply(readingOn(read), Event.ReadFailed({ answers: read })),
      PlanningPhase.apply(readingOn(READ_AGAIN), Event.ReadFailed({ answers: READ_AGAIN })),
      PlanningPhase.apply(matchingOn(MATCH), Event.MatchFailed({ answers: MATCH })),
    ]

    // Assert
    expect(outcomes).toEqual([
      Machine.Outcome.Failed({ failure: read }),
      Machine.Outcome.Failed({ failure: READ_AGAIN }),
      Machine.Outcome.Failed({ failure: MATCH }),
    ])
  })

  it('should change nothing for an answer to a side effect it does not wait on, though equal to the one it does', () => {
    // Arrange — each state waits on an equal side effect that is not the same object
    const read = readOf()
    const readAgain = SideEffect.ReadAgain({ ...READ_AGAIN })
    const match = SideEffect.Match({ ...MATCH })
    const states = [readingOn(readOf()), readingOn(readAgain), matchingOn(match)]
    const events = [
      Event.ReadFinished({ answers: read, batchCopies: BATCH, readAt: READ_AT }),
      Event.ReadFailed({ answers: read }),
      Event.ReadAgainFinished({ answers: READ_AGAIN, batchCopies: BATCH_READ_AGAIN }),
      Event.ReadFailed({ answers: READ_AGAIN }),
      Event.MatchFinished({ answers: MATCH, plan: planOf([tyraA]) }),
      Event.MatchFailed({ answers: MATCH }),
    ]

    // Act
    const outcomes = states.flatMap((state) =>
      events.map((event) => ({ state, outcome: PlanningPhase.apply(state, event) }))
    )

    // Assert
    expect({
      equal: [readAgain, match].map(
        (sideEffect, index) => sideEffect === [READ_AGAIN, MATCH][index]
      ),
      unchanged: outcomes.every(({ state, outcome }) =>
        Option.exists(
          continuing(outcome),
          (applied) => applied.state === state && applied.sideEffects.length === 0
        )
      ),
    }).toEqual({ equal: [false, false], unchanged: true })
    expect(readAgain).toEqual(READ_AGAIN)
  })
})

describe('PlanningPhase.failedAnswerTo', () => {
  it('should answer a read and a read again as ReadFailed and a match as MatchFailed, each answering that very side effect', () => {
    // Arrange
    const read = readOf()
    const sideEffects = [read, READ_AGAIN, MATCH]

    // Act
    const answers = sideEffects.map(PlanningPhase.failedAnswerTo)

    // Assert
    expect({
      answers,
      answersThatVerySideEffect: answers.map(
        (answer, index) => answer.answers === sideEffects[index]
      ),
    }).toEqual({
      answers: [
        Event.ReadFailed({ answers: read }),
        Event.ReadFailed({ answers: READ_AGAIN }),
        Event.MatchFailed({ answers: MATCH }),
      ],
      answersThatVerySideEffect: [true, true, true],
    })
  })
})

describe('PlanningPhase.handleReadSideEffect and handleReadAgainSideEffect', () => {
  it('should read the picks under the side effect’s settings, at the clock’s instant, answering that very side effect', async () => {
    // Arrange
    const sideEffect = readOf()

    // Act
    const answer = await Effect.runPromise(
      PlanningPhase.handleReadSideEffect(registry, sideEffect).pipe(
        Effect.provide(TestContext.TestContext)
      )
    )

    // Assert
    expect({
      tag: answer._tag,
      answers: answer.answers === sideEffect,
      readAt: answer._tag === 'ReadFinished' ? answer.readAt : null,
      patients: answer._tag === 'ReadFinished' ? patientsReadIn(answer.batchCopies) : [],
    }).toEqual({
      tag: 'ReadFinished',
      answers: true,
      readAt: DateTime.unsafeMake(0),
      patients: ['America/Toronto'],
    })
  })

  it('should time the read at the clock’s instant when it starts, not when it ends', async () => {
    // Arrange — the decode takes an hour
    const anHourLong = registryDecodingAfter(TestClock.adjust('1 hour'))

    // Act
    const answer = await Effect.runPromise(
      PlanningPhase.handleReadSideEffect(anHourLong, readOf()).pipe(
        Effect.provide(TestContext.TestContext)
      )
    )

    // Assert
    expect(answer._tag === 'ReadFinished' ? answer.readAt : answer._tag).toEqual(
      DateTime.unsafeMake(0)
    )
  })

  it('should read the formats asked again under the new settings, the rest of the batch as read', async () => {
    // Arrange
    const read = await Effect.runPromise(PlanningPhase.handleReadSideEffect(registry, readOf()))
    const batchCopies = read._tag === 'ReadFinished' ? read.batchCopies : BATCH
    const sideEffect = SideEffect.ReadAgain({
      batchCopies,
      formats: ['lifelabs-pdf'],
      settings: SETTINGS_WITH_VANCOUVER,
      readAt: READ_AT,
    })

    // Act
    const answer = await Effect.runPromise(
      PlanningPhase.handleReadAgainSideEffect(registry, sideEffect)
    )

    // Assert
    expect({
      tag: answer._tag,
      answers: answer.answers === sideEffect,
      patients: answer._tag === 'ReadAgainFinished' ? patientsReadIn(answer.batchCopies) : [],
      copies: answer._tag === 'ReadAgainFinished' ? copiesOf(answer.batchCopies).length : 0,
    }).toEqual({
      tag: 'ReadAgainFinished',
      answers: true,
      patients: ['America/Vancouver'],
      copies: copiesOf(batchCopies).length,
    })
  })

  it('should log and answer as failed a read whose decode dies, a read again whose decode dies, and a read that is interrupted', async () => {
    // Arrange
    const dies = registryDecodingAfter(Effect.dieMessage('the file vanished'))
    const interrupted = registryDecodingAfter(Effect.interrupt)
    const read = readOf()
    const readAgain = SideEffect.ReadAgain({
      batchCopies: await Effect.runPromise(
        PlanningPhase.handleReadSideEffect(registry, read).pipe(
          Effect.map((answer) => (answer._tag === 'ReadFinished' ? answer.batchCopies : BATCH))
        )
      ),
      formats: ['lifelabs-pdf'],
      settings: SETTINGS_WITH_VANCOUVER,
      readAt: READ_AT,
    })
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const answers = await Effect.runPromise(
      Effect.all([
        PlanningPhase.handleReadSideEffect(dies, read),
        PlanningPhase.handleReadAgainSideEffect(dies, readAgain),
        PlanningPhase.handleReadSideEffect(interrupted, read),
      ]).pipe(Effect.provide(layer))
    )

    // Assert
    expect({
      answers,
      sameSideEffects: answers.map(
        (answer, index) => answer.answers === [read, readAgain, read][index]
      ),
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      answers: [
        Event.ReadFailed({ answers: read }),
        Event.ReadFailed({ answers: readAgain }),
        Event.ReadFailed({ answers: read }),
      ],
      sameSideEffects: [true, true, true],
      logs: [
        'ERROR The picked files could not be read',
        'ERROR The files could not be read again under the new settings',
        'ERROR The picked files could not be read',
      ],
    })
  })
})

describe('PlanningPhase.handleMatchSideEffect', () => {
  it('should plan the side effect’s batch against the server, answering that very side effect', async () => {
    // Arrange
    const { result: expected } = await runAgainst(planImport(SAMPLE_COPIES, matchAgainstServer), [
      storedTyra,
    ])

    // Act
    const { result: answer } = await runAgainst(
      PlanningPhase.handleMatchSideEffect(matchAgainstServer, MATCH),
      [storedTyra]
    )

    // Assert
    expect({ answer, answers: answer.answers === MATCH }).toEqual({
      answer: Event.MatchFinished({ answers: MATCH, plan: expected }),
      answers: true,
    })
  })

  it('should log and answer as failed a match that fails, one that dies and one that is interrupted', async () => {
    // Arrange
    const unreachable: Matcher<string, never> = () => Effect.fail('unreachable')
    const dies: Matcher<never, never> = () => Effect.dieMessage('the server vanished')
    const interrupted: Matcher<never, never> = () => Effect.interrupt
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const answers = await Effect.runPromise(
      Effect.all([
        PlanningPhase.handleMatchSideEffect(unreachable, MATCH),
        PlanningPhase.handleMatchSideEffect(dies, MATCH),
        PlanningPhase.handleMatchSideEffect(interrupted, MATCH),
      ]).pipe(Effect.provide(layer))
    )

    // Assert
    expect({
      answers,
      sameSideEffect: answers.map((answer) => answer.answers === MATCH),
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      answers: Array.from({ length: 3 }, () => Event.MatchFailed({ answers: MATCH })),
      sameSideEffect: [true, true, true],
      logs: Array.from(
        { length: 3 },
        () => "ERROR The files' records could not be matched against the server"
      ),
    })
  })
})

describe('PlanningPhase.handleSideEffect', () => {
  it('should read again and match under the read again’s settings, at the instant the batch was first read, through each side effect’s own handler', async () => {
    // Arrange
    const environment = { registry, matcher: noServer }
    const read = await Effect.runPromise(PlanningPhase.handleReadSideEffect(registry, readOf()))
    const plannedBatch: PlannedBatch = {
      batchCopies: read._tag === 'ReadFinished' ? read.batchCopies : BATCH,
      settings: defaultFormatSettings,
      readAt: READ_AT,
      plan: planOf([]),
    }
    const started = PlanningPhase.again(SETTINGS_WITH_VANCOUVER, plannedBatch)

    // Act
    const finished = await Effect.runPromise(
      Effect.gen(function* () {
        const [readAgain] = started.sideEffects
        if (readAgain === undefined) return Option.none()
        const readAgainAnswered = PlanningPhase.apply(
          started.state,
          yield* PlanningPhase.handleSideEffect(environment, readAgain)
        )
        if (readAgainAnswered._tag !== 'Continues') return Option.none()
        const [match] = readAgainAnswered.sideEffects
        if (match === undefined) return Option.none()
        return Option.some(
          PlanningPhase.apply(
            readAgainAnswered.state,
            yield* PlanningPhase.handleSideEffect(environment, match)
          )
        )
      })
    )

    // Assert
    expect(
      Option.map(finished, (outcome) =>
        outcome._tag === 'Finished'
          ? {
              settings: outcome.handedOn.settings,
              readAt: outcome.handedOn.readAt,
              patients: patientsPlannedIn(outcome.handedOn.plan),
            }
          : outcome._tag
      )
    ).toEqual(
      Option.some({
        settings: SETTINGS_WITH_VANCOUVER,
        readAt: READ_AT,
        patients: ['America/Vancouver'],
      })
    )
  })
})
