import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { LoggingLayerTest } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Effect, Option, TestClock, TestContext } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type BatchCopies, copiesOf } from '../domain/batch/batch-copies.ts'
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
import type { BatchAsRead, PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import {
  patientsPlannedIn,
  patientsReadIn,
  registry,
  registryDecodingAfter,
  REPORT_PICKS,
} from '../read/read-picked-files.test-helpers.ts'
import { defaultFormatSettings } from '../registry.ts'
import * as PlanningMachine from './planning-machine.ts'

/**
 * Covers the Planning machine: how it starts, its apply event by event, and
 * its handlers over a fake registry (a LifeLabs report that reads a Patient
 * keyed by its time zone) and an in-memory server. An answer is taken only
 * when it answers the very side effect waited on.
 */

const { Event, SideEffect, State } = PlanningMachine

/** The sample copies as one format's batch. */
const SAMPLE_BATCH: BatchCopies = {
  formats: [{ format: 'har', files: [], copies: SAMPLE_COPIES, notes: [], unreadableFiles: [] }],
  unrecognizedFiles: [],
}

/** The read of the tests' pick under `settings`. */
const readOf = (settings = defaultFormatSettings): PlanningMachine.ReadFiles =>
  SideEffect.ReadFiles({ picks: REPORT_PICKS, settings })

/** The plan of {@link SAMPLE_BATCH} to run, the batch read under the Vancouver settings at the tests' instant. */
const PLAN_BATCH = SideEffect.PlanBatch({
  batch: { batchCopies: SAMPLE_BATCH, settings: SETTINGS_WITH_VANCOUVER, readAt: READ_AT },
})

/** The Planning machine waiting on `read`. */
const readingFilesOn = (
  read: PlanningMachine.ReadFiles | PlanningMachine.ReadFilesAgain
): PlanningMachine.State => State.ReadingFiles({ waitingOn: read })

/** The Planning machine waiting on `planBatch`. */
const planningBatchOn = (planBatch: PlanningMachine.PlanBatch): PlanningMachine.State =>
  State.PlanningBatch({ waitingOn: planBatch })

/** {@link BATCH} as first read, under the default settings at the tests' instant. */
const BATCH_AS_READ: BatchAsRead = {
  batchCopies: BATCH,
  settings: defaultFormatSettings,
  readAt: READ_AT,
}

/** The read again of {@link BATCH_AS_READ}'s LifeLabs files under the Vancouver settings. */
const READ_AGAIN = SideEffect.ReadFilesAgain({
  batch: BATCH_AS_READ,
  formats: ['lifelabs-pdf'],
  settings: SETTINGS_WITH_VANCOUVER,
})

/** The side effects an outcome gives, and the state it continues at; `None` for an outcome that does not continue. */
const continuing = (
  outcome: Machine.Outcome<PlanningMachine.State, PlanningMachine.SideEffect, PlannedBatch, unknown>
): Option.Option<Machine.Transition<PlanningMachine.State, PlanningMachine.SideEffect>> =>
  outcome._tag === 'Continues'
    ? Option.some({ destination: outcome.destination, sideEffects: outcome.sideEffects })
    : Option.none()

describe('PlanningMachine.startReadingFiles and startReadingFilesAgain', () => {
  it('should start reading the picks under the settings it starts with, giving that read', () => {
    // Arrange / Act
    const { destination, sideEffects } = PlanningMachine.startReadingFiles(
      SETTINGS_WITH_VANCOUVER,
      REPORT_PICKS
    )

    // Assert
    const read = SideEffect.ReadFiles({ picks: REPORT_PICKS, settings: SETTINGS_WITH_VANCOUVER })
    expect({
      destination,
      sideEffects,
      waitsOnWhatItGave: destination.waitingOn === sideEffects[0],
    }).toEqual({
      destination: State.ReadingFiles({ waitingOn: read }),
      sideEffects: [read],
      waitsOnWhatItGave: true,
    })
  })

  it('should start again reading the formats whose settings differ from those the batch was read under, keeping the instant it was first read', () => {
    // Arrange
    const plannedBatch = plannedBatchOf(planOf([tyraA]))

    // Act
    const changed = PlanningMachine.startReadingFilesAgain(SETTINGS_WITH_VANCOUVER, plannedBatch)
    const unchanged = PlanningMachine.startReadingFilesAgain(defaultFormatSettings, plannedBatch)

    // Assert
    const unchangedRead = SideEffect.ReadFilesAgain({
      batch: BATCH_AS_READ,
      formats: [],
      settings: defaultFormatSettings,
    })
    expect([changed, unchanged]).toEqual([
      { destination: readingFilesOn(READ_AGAIN), sideEffects: [READ_AGAIN] },
      { destination: readingFilesOn(unchangedRead), sideEffects: [unchangedRead] },
    ])
    expect(changed.destination.waitingOn).toBe(changed.sideEffects[0])
  })
})

describe('PlanningMachine.apply', () => {
  it('should plan the batch the files were read as', () => {
    // Arrange
    const read = readOf(SETTINGS_WITH_VANCOUVER)
    const batch = { batchCopies: BATCH, settings: SETTINGS_WITH_VANCOUVER, readAt: READ_AT }

    // Act
    const outcome = PlanningMachine.apply({
      state: readingFilesOn(read),
      event: Event.FilesWereRead({ answers: read, batch }),
    })

    // Assert
    const planBatch = SideEffect.PlanBatch({ batch })
    expect(outcome).toEqual(
      Machine.Outcome.Continues({
        destination: planningBatchOn(planBatch),
        sideEffects: [planBatch],
      })
    )
    expect(
      Option.map(
        continuing(outcome),
        ({ destination, sideEffects }) => destination.waitingOn === sideEffects[0]
      )
    ).toEqual(Option.some(true))
  })

  it('should plan the batch the files were read again as', () => {
    // Arrange
    const batch = {
      batchCopies: BATCH_READ_AGAIN,
      settings: SETTINGS_WITH_VANCOUVER,
      readAt: READ_AT,
    }

    // Act
    const outcome = PlanningMachine.apply({
      state: readingFilesOn(READ_AGAIN),
      event: Event.FilesWereReadAgain({ answers: READ_AGAIN, batch }),
    })

    // Assert
    const planBatch = SideEffect.PlanBatch({ batch })
    expect(outcome).toEqual(
      Machine.Outcome.Continues({
        destination: planningBatchOn(planBatch),
        sideEffects: [planBatch],
      })
    )
  })

  it('should hand on the batch planned: the batch as read that the PlanBatch names, and the plan', () => {
    // Arrange
    const plan = planOf([tyraA])

    // Act
    const outcome = PlanningMachine.apply({
      state: planningBatchOn(PLAN_BATCH),
      event: Event.BatchWasPlanned({ answers: PLAN_BATCH, plan }),
    })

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

  it('should fail with the side effect that failed: a ReadFiles, a ReadFilesAgain or a PlanBatch', () => {
    // Arrange
    const read = readOf()

    // Act
    const outcomes = [
      PlanningMachine.apply({
        state: readingFilesOn(read),
        event: Event.ReadingFilesFailed({ answers: read }),
      }),
      PlanningMachine.apply({
        state: readingFilesOn(READ_AGAIN),
        event: Event.ReadingFilesFailed({ answers: READ_AGAIN }),
      }),
      PlanningMachine.apply({
        state: planningBatchOn(PLAN_BATCH),
        event: Event.PlanningBatchFailed({ answers: PLAN_BATCH }),
      }),
    ]

    // Assert
    expect(outcomes).toEqual([
      Machine.Outcome.Failed({ failure: read }),
      Machine.Outcome.Failed({ failure: READ_AGAIN }),
      Machine.Outcome.Failed({ failure: PLAN_BATCH }),
    ])
  })

  it('should change nothing for an answer to a side effect it does not wait on, though equal to the one it does', () => {
    // Arrange — each state waits on an equal side effect that is not the same object
    const read = readOf()
    const readAgain = SideEffect.ReadFilesAgain({ ...READ_AGAIN })
    const planBatch = SideEffect.PlanBatch({ ...PLAN_BATCH })
    const states = [readingFilesOn(readOf()), readingFilesOn(readAgain), planningBatchOn(planBatch)]
    const events = [
      Event.FilesWereRead({ answers: read, batch: BATCH_AS_READ }),
      Event.ReadingFilesFailed({ answers: read }),
      Event.FilesWereReadAgain({
        answers: READ_AGAIN,
        batch: { ...BATCH_AS_READ, batchCopies: BATCH_READ_AGAIN },
      }),
      Event.ReadingFilesFailed({ answers: READ_AGAIN }),
      Event.BatchWasPlanned({ answers: PLAN_BATCH, plan: planOf([tyraA]) }),
      Event.PlanningBatchFailed({ answers: PLAN_BATCH }),
    ]

    // Act
    const outcomes = states.flatMap((state) =>
      events.map((event) => PlanningMachine.apply({ state, event }))
    )

    // Assert
    expect({
      equal: [readAgain, planBatch].map(
        (sideEffect, index) => sideEffect === [READ_AGAIN, PLAN_BATCH][index]
      ),
      outcomes,
    }).toEqual({
      equal: [false, false],
      outcomes: states.flatMap(() => events.map(() => Machine.Outcome.Unchanged())),
    })
    expect(readAgain).toEqual(READ_AGAIN)
  })
})

describe('PlanningMachine.failedAnswerTo', () => {
  it('should answer a ReadFiles and a ReadFilesAgain as ReadingFilesFailed and a PlanBatch as PlanningBatchFailed, each answering that very side effect', () => {
    // Arrange
    const read = readOf()
    const sideEffects = [read, READ_AGAIN, PLAN_BATCH]

    // Act
    const answers = sideEffects.map(PlanningMachine.failedAnswerTo)

    // Assert
    expect({
      answers,
      answersThatVerySideEffect: answers.map(
        (answer, index) => answer.answers === sideEffects[index]
      ),
    }).toEqual({
      answers: [
        Event.ReadingFilesFailed({ answers: read }),
        Event.ReadingFilesFailed({ answers: READ_AGAIN }),
        Event.PlanningBatchFailed({ answers: PLAN_BATCH }),
      ],
      answersThatVerySideEffect: [true, true, true],
    })
  })
})

describe('PlanningMachine.handleReadFilesSideEffect and handleReadFilesAgainSideEffect', () => {
  it('should read the picks under the side effect’s settings, at the clock’s instant, answering that very side effect with the batch read under those settings', async () => {
    // Arrange
    const sideEffect = readOf()

    // Act
    const answer = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(registry, sideEffect).pipe(
        Effect.provide(TestContext.TestContext)
      )
    )

    // Assert
    expect({
      tag: answer._tag,
      answers: answer.answers === sideEffect,
      settings: answer._tag === 'FilesWereRead' ? answer.batch.settings : null,
      readAt: answer._tag === 'FilesWereRead' ? answer.batch.readAt : null,
      patients: answer._tag === 'FilesWereRead' ? patientsReadIn(answer.batch.batchCopies) : [],
    }).toEqual({
      tag: 'FilesWereRead',
      answers: true,
      settings: sideEffect.settings,
      readAt: DateTime.unsafeMake(0),
      patients: ['America/Toronto'],
    })
  })

  it('should time the read at the clock’s instant when it starts, not when it ends', async () => {
    // Arrange — the decode takes an hour
    const anHourLong = registryDecodingAfter(TestClock.adjust('1 hour'))

    // Act
    const answer = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(anHourLong, readOf()).pipe(
        Effect.provide(TestContext.TestContext)
      )
    )

    // Assert
    expect(answer._tag === 'FilesWereRead' ? answer.batch.readAt : answer._tag).toEqual(
      DateTime.unsafeMake(0)
    )
  })

  it('should read the formats asked again under the new settings, the rest of the batch as read, answering with the batch read under the new settings at the instant it was first read', async () => {
    // Arrange
    const read = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(registry, readOf())
    )
    const batchCopies = read._tag === 'FilesWereRead' ? read.batch.batchCopies : BATCH
    const sideEffect = SideEffect.ReadFilesAgain({
      batch: { batchCopies, settings: defaultFormatSettings, readAt: READ_AT },
      formats: ['lifelabs-pdf'],
      settings: SETTINGS_WITH_VANCOUVER,
    })

    // Act
    const answer = await Effect.runPromise(
      PlanningMachine.handleReadFilesAgainSideEffect(registry, sideEffect)
    )

    // Assert
    expect({
      tag: answer._tag,
      answers: answer.answers === sideEffect,
      settings: answer._tag === 'FilesWereReadAgain' ? answer.batch.settings : null,
      readAt: answer._tag === 'FilesWereReadAgain' ? answer.batch.readAt : null,
      patients:
        answer._tag === 'FilesWereReadAgain' ? patientsReadIn(answer.batch.batchCopies) : [],
      copies: answer._tag === 'FilesWereReadAgain' ? copiesOf(answer.batch.batchCopies).length : 0,
    }).toEqual({
      tag: 'FilesWereReadAgain',
      answers: true,
      settings: SETTINGS_WITH_VANCOUVER,
      readAt: READ_AT,
      patients: ['America/Vancouver'],
      copies: copiesOf(batchCopies).length,
    })
  })

  it('should log and answer as failed a read whose decode dies, a read again whose decode dies, and a read that is interrupted', async () => {
    // Arrange
    const dies = registryDecodingAfter(Effect.dieMessage('the file vanished'))
    const interrupted = registryDecodingAfter(Effect.interrupt)
    const read = readOf()
    const readAgain = SideEffect.ReadFilesAgain({
      batch: await Effect.runPromise(
        PlanningMachine.handleReadFilesSideEffect(registry, read).pipe(
          Effect.map((answer) => (answer._tag === 'FilesWereRead' ? answer.batch : BATCH_AS_READ))
        )
      ),
      formats: ['lifelabs-pdf'],
      settings: SETTINGS_WITH_VANCOUVER,
    })
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const answers = await Effect.runPromise(
      Effect.all([
        PlanningMachine.handleReadFilesSideEffect(dies, read),
        PlanningMachine.handleReadFilesAgainSideEffect(dies, readAgain),
        PlanningMachine.handleReadFilesSideEffect(interrupted, read),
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
        Event.ReadingFilesFailed({ answers: read }),
        Event.ReadingFilesFailed({ answers: readAgain }),
        Event.ReadingFilesFailed({ answers: read }),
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

describe('PlanningMachine.handlePlanBatchSideEffect', () => {
  it('should plan the side effect’s batch against the server, answering that very side effect', async () => {
    // Arrange
    const { result: expected } = await runAgainst(planImport(SAMPLE_COPIES, matchAgainstServer), [
      storedTyra,
    ])

    // Act
    const { result: answer } = await runAgainst(
      PlanningMachine.handlePlanBatchSideEffect(matchAgainstServer, PLAN_BATCH),
      [storedTyra]
    )

    // Assert
    expect({ answer, answers: answer.answers === PLAN_BATCH }).toEqual({
      answer: Event.BatchWasPlanned({ answers: PLAN_BATCH, plan: expected }),
      answers: true,
    })
  })

  it('should log and answer as failed a PlanBatch that fails, one that dies and one that is interrupted', async () => {
    // Arrange
    const unreachable: Matcher<string, never> = () => Effect.fail('unreachable')
    const dies: Matcher<never, never> = () => Effect.dieMessage('the server vanished')
    const interrupted: Matcher<never, never> = () => Effect.interrupt
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const answers = await Effect.runPromise(
      Effect.all([
        PlanningMachine.handlePlanBatchSideEffect(unreachable, PLAN_BATCH),
        PlanningMachine.handlePlanBatchSideEffect(dies, PLAN_BATCH),
        PlanningMachine.handlePlanBatchSideEffect(interrupted, PLAN_BATCH),
      ]).pipe(Effect.provide(layer))
    )

    // Assert
    expect({
      answers,
      sameSideEffect: answers.map((answer) => answer.answers === PLAN_BATCH),
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      answers: Array.from({ length: 3 }, () => Event.PlanningBatchFailed({ answers: PLAN_BATCH })),
      sameSideEffect: [true, true, true],
      logs: Array.from(
        { length: 3 },
        () => "ERROR The files' records could not be matched against the server"
      ),
    })
  })
})

describe('PlanningMachine.handleSideEffect', () => {
  it('should read again and plan the batch under the read again’s settings, at the instant the batch was first read, through each side effect’s own handler', async () => {
    // Arrange
    const environment = { registry, matcher: noServer }
    const read = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(registry, readOf())
    )
    const plannedBatch: PlannedBatch = {
      batchCopies: read._tag === 'FilesWereRead' ? read.batch.batchCopies : BATCH,
      settings: defaultFormatSettings,
      readAt: READ_AT,
      plan: planOf([]),
    }
    const {
      destination: readingFilesAgain,
      sideEffects: [readFilesAgain],
    } = PlanningMachine.startReadingFilesAgain(SETTINGS_WITH_VANCOUVER, plannedBatch)

    // Act
    const finished = await Effect.runPromise(
      Effect.gen(function* () {
        if (readFilesAgain === undefined) return Option.none()
        const readAgainAnswered = PlanningMachine.apply({
          state: readingFilesAgain,
          event: yield* PlanningMachine.handleSideEffect(environment, readFilesAgain),
        })
        if (readAgainAnswered._tag !== 'Continues') return Option.none()
        const {
          destination: planningBatch,
          sideEffects: [planBatch],
        } = readAgainAnswered
        if (planBatch === undefined) return Option.none()
        return Option.some(
          PlanningMachine.apply({
            state: planningBatch,
            event: yield* PlanningMachine.handleSideEffect(environment, planBatch),
          })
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
