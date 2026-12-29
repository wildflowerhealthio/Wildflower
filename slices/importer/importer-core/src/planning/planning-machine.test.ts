// oxlint-disable import/max-dependencies -- runs the machine over a batch, a fake registry and a server, each from its own helpers
import { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { LoggingLayerTest } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Effect, Fiber, Option, TestClock, TestContext } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type BatchAsRead,
  fileSetRecordsOf,
  FileSet,
  type PlannedBatch,
  RequestedSettings,
} from '../domain/index.ts'
import { SAMPLE_FILE_SET_RECORDS, storedTyra, tyraA } from '../testing/import-plan.test-helpers.ts'
import { runAgainst } from '../testing/plan-import.test-helpers.ts'
import {
  BATCH,
  BATCH_READ_AGAIN,
  LIFELABS_DEFAULT,
  LIFELABS_IN_VANCOUVER,
  IN_READER_TIME_ZONE,
  plannedBatchOf,
  READ_AT,
  READER_TIME_ZONE,
  SETTINGS_BY_ID_WITH_VANCOUVER,
} from '../testing/planned-batch.test-helpers.ts'
import {
  patientsPlannedIn,
  patientsReadIn,
  registry,
  registryDecodingAfter,
  REPORT_PICKS,
} from '../testing/read-picked-files.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
import * as FindCandidates from './plan-batch/find-on-server/find-candidates.ts'
import * as FindExternalReferenceTargets from './plan-batch/find-on-server/find-external-reference-targets.ts'
import { StoredRecordUnreadable } from './plan-batch/find-on-server/stored-record-unreadable.ts'
import { planImport } from './plan-batch/plan-import.ts'
import * as PlanningFailure from './planning-failure.ts'
import * as PlanningMachine from './planning-machine.ts'
import type { ReadRegistry } from './read-files/claim-picks.ts'

/**
 * Covers the Planning machine: how it starts, its apply event by event, and
 * its handlers over a fake registry (a LifeLabs report that reads a Patient
 * keyed by its time zone) and an in-memory server. An answer is taken only
 * when it answers the very side effect waited on.
 */

const { Event, SideEffect, State } = PlanningMachine

/** The sample file-set records as one HAR file set's records, a batch but for when it was read. */
const SAMPLE_BATCH: Omit<BatchAsRead, 'readAt'> = {
  fileSets: [
    FileSet.read({
      format: 'har',
      pickedFiles: [
        await Effect.runPromise(
          PickedFile.precomputeContentHash({
            id: '0:a.har',
            fileName: 'a.har',
            bytes: new TextEncoder().encode('a.har'),
            lastModified: Option.none(),
          })
        ),
      ],
      settings: null,
      records: SAMPLE_FILE_SET_RECORDS,
      notes: [],
      answeredDecodeDiagnosticQuestions: [],
    }),
  ],
  unreadableFiles: [],
  unrecognizedFiles: [],
  duplicateFiles: [],
}

/** The read of the tests' pick. */
const readOf = (): PlanningMachine.ReadFiles => SideEffect.ReadFiles({ picks: REPORT_PICKS })

/** The plan of {@link SAMPLE_BATCH} to run, the batch read at the tests' instant. */
const PLAN_BATCH = SideEffect.PlanBatch({ batch: { ...SAMPLE_BATCH, readAt: READ_AT } })

/** The Planning machine waiting on `read`. */
const readingFilesOn = (
  read: PlanningMachine.ReadFiles | PlanningMachine.ReadFilesAgain
): PlanningMachine.State => State.ReadingFiles({ waitingOn: read })

/** The Planning machine waiting on `planBatch`. */
const planningBatchOn = (planBatch: PlanningMachine.PlanBatch): PlanningMachine.State =>
  State.PlanningBatch({ waitingOn: planBatch })

/** {@link BATCH} as first read, at the tests' instant. */
const BATCH_AS_READ: BatchAsRead = { ...BATCH, readAt: READ_AT }

/** The read again of {@link BATCH_AS_READ}, its report's settings set to Vancouver. */
const READ_AGAIN = SideEffect.ReadFilesAgain({
  batch: BATCH_AS_READ,
  settings: SETTINGS_BY_ID_WITH_VANCOUVER,
})

/** The side effects an outcome gives, and the state it continues at; `None` for an outcome that does not continue. */
const continuing = (
  outcome: Machine.Outcome<PlanningMachine.State, PlanningMachine.SideEffect, PlannedBatch, unknown>
): Option.Option<Machine.Transition<PlanningMachine.State, PlanningMachine.SideEffect>> =>
  outcome._tag === 'Continues'
    ? Option.some({ destination: outcome.destination, sideEffects: outcome.sideEffects })
    : Option.none()

describe('PlanningMachine.startReadingFiles and startReadingFilesAgain', () => {
  it('should start reading the picks, giving that read', () => {
    // Arrange / Act
    const { destination, sideEffects } = PlanningMachine.startReadingFiles(REPORT_PICKS)

    // Assert
    const read = readOf()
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

  it('should start again reading the batch under each file set’s requested settings, keeping the instant it was first read', () => {
    // Arrange
    const plannedBatch = plannedBatchOf(planOf([tyraA]))

    // Act
    const changed = PlanningMachine.startReadingFilesAgain(
      SETTINGS_BY_ID_WITH_VANCOUVER,
      plannedBatch
    )
    const unchanged = PlanningMachine.startReadingFilesAgain(RequestedSettings.empty, plannedBatch)

    // Assert
    const unchangedRead = SideEffect.ReadFilesAgain({
      batch: BATCH_AS_READ,
      settings: RequestedSettings.empty,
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
    const read = readOf()
    const batch = BATCH_AS_READ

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
    const batch = { ...BATCH_READ_AGAIN, readAt: READ_AT }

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
        handedOn: { ...SAMPLE_BATCH, readAt: READ_AT, plan },
      })
    )
  })

  it('should fail with the side effect that failed and why: a ReadFiles, a ReadFilesAgain or a PlanBatch, each for its failure', () => {
    // Arrange
    const read = readOf()

    // Act
    const outcomes = [
      PlanningMachine.apply({
        state: readingFilesOn(read),
        event: Event.ReadingFilesFailed({
          answers: read,
          failure: PlanningFailure.FilesNotRead(),
        }),
      }),
      PlanningMachine.apply({
        state: readingFilesOn(READ_AGAIN),
        event: Event.ReadingFilesFailed({
          answers: READ_AGAIN,
          failure: PlanningFailure.ReadingTimedOut(),
        }),
      }),
      PlanningMachine.apply({
        state: planningBatchOn(PLAN_BATCH),
        event: Event.PlanningBatchFailed({
          answers: PLAN_BATCH,
          failure: PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }),
        }),
      }),
    ]

    // Assert
    expect(outcomes).toEqual([
      Machine.Outcome.Failed({
        failure: { sideEffect: read, failure: PlanningFailure.FilesNotRead() },
      }),
      Machine.Outcome.Failed({
        failure: { sideEffect: READ_AGAIN, failure: PlanningFailure.ReadingTimedOut() },
      }),
      Machine.Outcome.Failed({
        failure: {
          sideEffect: PLAN_BATCH,
          failure: PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }),
        },
      }),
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
      Event.ReadingFilesFailed({ answers: read, failure: PlanningFailure.FilesNotRead() }),
      Event.FilesWereReadAgain({
        answers: READ_AGAIN,
        batch: { ...BATCH_READ_AGAIN, readAt: READ_AT },
      }),
      Event.ReadingFilesFailed({ answers: READ_AGAIN, failure: PlanningFailure.FilesNotRead() }),
      Event.BatchWasPlanned({ answers: PLAN_BATCH, plan: planOf([tyraA]) }),
      Event.PlanningBatchFailed({ answers: PLAN_BATCH, failure: PlanningFailure.MatchingFailed() }),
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
  it('should answer a ReadFiles and a ReadFilesAgain as ReadingFilesFailed, files not read, and a PlanBatch as PlanningBatchFailed, matching failed, each answering that very side effect', () => {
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
        Event.ReadingFilesFailed({ answers: read, failure: PlanningFailure.FilesNotRead() }),
        Event.ReadingFilesFailed({ answers: READ_AGAIN, failure: PlanningFailure.FilesNotRead() }),
        Event.PlanningBatchFailed({
          answers: PLAN_BATCH,
          failure: PlanningFailure.MatchingFailed(),
        }),
      ],
      answersThatVerySideEffect: [true, true, true],
    })
  })
})

describe('PlanningMachine.handleReadFilesSideEffect and handleReadFilesAgainSideEffect', () => {
  it('should read the picks under their formats’ default settings, at the clock’s instant, answering that very side effect', async () => {
    // Arrange
    const sideEffect = readOf()

    // Act
    const answer = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(registry, sideEffect).pipe(
        Effect.provide(TestContext.TestContext),
        Effect.provide(IN_READER_TIME_ZONE)
      )
    )

    // Assert
    expect({
      tag: answer._tag,
      answers: answer.answers === sideEffect,
      readUnder:
        answer._tag === 'FilesWereRead'
          ? answer.batch.fileSets.map(({ settings }) => settings)
          : null,
      readAt: answer._tag === 'FilesWereRead' ? answer.batch.readAt : null,
      patients: answer._tag === 'FilesWereRead' ? patientsReadIn(answer.batch) : [],
    }).toEqual({
      tag: 'FilesWereRead',
      answers: true,
      readUnder: [LIFELABS_DEFAULT],
      readAt: DateTime.unsafeMakeZoned(0, { timeZone: READER_TIME_ZONE }),
      patients: ['America/Toronto'],
    })
  })

  it('should time the read at the clock’s instant when it starts, not when it ends', async () => {
    // Arrange — the decode takes a minute
    const aMinuteLong = registryDecodingAfter(TestClock.adjust('1 minute'))

    // Act
    const answer = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(aMinuteLong, readOf()).pipe(
        Effect.provide(TestContext.TestContext),
        Effect.provide(IN_READER_TIME_ZONE)
      )
    )

    // Assert
    expect(answer._tag === 'FilesWereRead' ? answer.batch.readAt : answer._tag).toEqual(
      DateTime.unsafeMakeZoned(0, { timeZone: READER_TIME_ZONE })
    )
  })

  it('should read again the file sets whose settings changed, answering with the batch read again at the instant it was first read', async () => {
    // Arrange
    const read = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(registry, readOf()).pipe(
        Effect.provide(IN_READER_TIME_ZONE)
      )
    )
    const batch = read._tag === 'FilesWereRead' ? { ...read.batch, readAt: READ_AT } : BATCH_AS_READ
    const sideEffect = SideEffect.ReadFilesAgain({
      batch,
      settings: SETTINGS_BY_ID_WITH_VANCOUVER,
    })

    // Act
    const answer = await Effect.runPromise(
      PlanningMachine.handleReadFilesAgainSideEffect(registry, sideEffect)
    )

    // Assert
    expect({
      tag: answer._tag,
      answers: answer.answers === sideEffect,
      readUnder:
        answer._tag === 'FilesWereReadAgain'
          ? answer.batch.fileSets.map(({ settings }) => settings)
          : null,
      readAt: answer._tag === 'FilesWereReadAgain' ? answer.batch.readAt : null,
      patients: answer._tag === 'FilesWereReadAgain' ? patientsReadIn(answer.batch) : [],
      fileSetRecords:
        answer._tag === 'FilesWereReadAgain' ? fileSetRecordsOf(answer.batch).length : 0,
    }).toEqual({
      tag: 'FilesWereReadAgain',
      answers: true,
      readUnder: [LIFELABS_IN_VANCOUVER],
      readAt: READ_AT,
      patients: ['America/Vancouver'],
      fileSetRecords: fileSetRecordsOf(batch).length,
    })
  })

  it('should decode again the one file set whose settings changed, and give every other file set back as it was read', async () => {
    // Arrange — two reports, each decode recording the files it was given
    const decodedFiles: string[][] = []
    const recording: ReadRegistry<never> = {
      ...registry,
      'lifelabs-pdf': {
        ...registry['lifelabs-pdf'],
        decode: (files, settings) =>
          Effect.suspend(() => {
            decodedFiles.push(files.map(({ fileName }) => fileName))
            return registry['lifelabs-pdf'].decode(files, settings)
          }),
      },
    }
    const picks = [
      { fileName: 'a.pdf', bytes: new TextEncoder().encode('a'), lastModified: Option.none() },
      { fileName: 'b.pdf', bytes: new TextEncoder().encode('b'), lastModified: Option.none() },
    ]
    const read = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(recording, SideEffect.ReadFiles({ picks })).pipe(
        Effect.provide(IN_READER_TIME_ZONE)
      )
    )
    const batch = read._tag === 'FilesWereRead' ? read.batch : BATCH_AS_READ
    const [first, second] = batch.fileSets
    if (first === undefined || second === undefined) throw new Error('Two file sets are read')
    const settings = RequestedSettings.withSettingsChanged(RequestedSettings.empty, {
      format: first.format,
      fileSetIds: [first.id],
      formatSettings: LIFELABS_IN_VANCOUVER,
    })
    decodedFiles.length = 0

    // Act
    const answer = await Effect.runPromise(
      PlanningMachine.handleReadFilesAgainSideEffect(
        recording,
        SideEffect.ReadFilesAgain({ batch, settings })
      )
    )

    // Assert
    const readAgain = answer._tag === 'FilesWereReadAgain' ? answer.batch.fileSets : []
    expect({
      decodedFiles,
      readUnder: readAgain.map(({ settings: readUnder }) => readUnder),
      secondAsRead: readAgain[1] === second,
    }).toEqual({
      decodedFiles: [['a.pdf']],
      readUnder: [LIFELABS_IN_VANCOUVER, LIFELABS_DEFAULT],
      secondAsRead: true,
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
          Effect.map((answer) => (answer._tag === 'FilesWereRead' ? answer.batch : BATCH_AS_READ)),
          Effect.provide(IN_READER_TIME_ZONE)
        )
      ),
      settings: SETTINGS_BY_ID_WITH_VANCOUVER,
    })
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const answers = await Effect.runPromise(
      Effect.all([
        PlanningMachine.handleReadFilesSideEffect(dies, read),
        PlanningMachine.handleReadFilesAgainSideEffect(dies, readAgain),
        PlanningMachine.handleReadFilesSideEffect(interrupted, read),
      ]).pipe(Effect.provide(layer), Effect.provide(IN_READER_TIME_ZONE))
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
        Event.ReadingFilesFailed({ answers: read, failure: PlanningFailure.FilesNotRead() }),
        Event.ReadingFilesFailed({ answers: readAgain, failure: PlanningFailure.FilesNotRead() }),
        Event.ReadingFilesFailed({ answers: read, failure: PlanningFailure.FilesNotRead() }),
      ],
      sameSideEffects: [true, true, true],
      logs: [
        'ERROR The picked files could not be read',
        'ERROR The files could not be read again under the new settings',
        'ERROR The picked files could not be read',
      ],
    })
  })
  it('should log and answer as timed out a read and a read again that outlast the reading time limit', async () => {
    // Arrange — every decode waits forever
    const neverDecodes = registryDecodingAfter(Effect.never)
    const read = readOf()
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const answers = await Effect.runPromise(
      Effect.gen(function* () {
        const running = yield* Effect.fork(
          Effect.all(
            [
              PlanningMachine.handleReadFilesSideEffect(neverDecodes, read),
              PlanningMachine.handleReadFilesAgainSideEffect(neverDecodes, READ_AGAIN),
            ],
            { concurrency: 'unbounded' }
          )
        )
        yield* TestClock.adjust(PlanningMachine.READING_FILES_TIME_LIMIT)
        return yield* Fiber.join(running)
      }).pipe(
        Effect.provide(layer),
        Effect.provide(TestContext.TestContext),
        Effect.provide(IN_READER_TIME_ZONE)
      )
    )

    // Assert
    expect({
      answers,
      sameSideEffects: answers.map((answer, index) => answer.answers === [read, READ_AGAIN][index]),
      // The two time out together, so their logs come in either order
      logs: logSink.map(({ level, message }) => `${level} ${message}`).toSorted(),
    }).toEqual({
      answers: [
        Event.ReadingFilesFailed({ answers: read, failure: PlanningFailure.ReadingTimedOut() }),
        Event.ReadingFilesFailed({
          answers: READ_AGAIN,
          failure: PlanningFailure.ReadingTimedOut(),
        }),
      ],
      sameSideEffects: [true, true],
      logs: [
        'ERROR The files could not be read again under the new settings',
        'ERROR The picked files could not be read',
      ],
    })
  })
})

describe('PlanningMachine.handlePlanBatchSideEffect', () => {
  it('should plan the side effect’s batch against the server, answering that very side effect', async () => {
    // Arrange
    const { result: expected } = await runAgainst(
      planImport(
        SAMPLE_FILE_SET_RECORDS,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      [storedTyra]
    )

    // Act
    const { result: answer } = await runAgainst(
      PlanningMachine.handlePlanBatchSideEffect(
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer,
        PLAN_BATCH
      ),
      [storedTyra]
    )

    // Assert
    expect({ answer, answers: answer.answers === PLAN_BATCH }).toEqual({
      answer: Event.BatchWasPlanned({ answers: PLAN_BATCH, plan: expected }),
      answers: true,
    })
  })

  it('should log and answer as failed a PlanBatch that fails, one that dies and one that is interrupted, matching failed, and one that fails on an unreadable stored record, naming it', async () => {
    // Arrange
    const unreachable: FindCandidates.Type<string, never> = () => Effect.fail('unreachable')
    const unreadable: FindCandidates.Type<StoredRecordUnreadable, never> = () =>
      Effect.fail(new StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }))
    const dies: FindCandidates.Type<never, never> = () => Effect.dieMessage('the server vanished')
    const interrupted: FindCandidates.Type<never, never> = () => Effect.interrupt
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const answers = await Effect.runPromise(
      Effect.all([
        PlanningMachine.handlePlanBatchSideEffect(
          unreachable,
          FindExternalReferenceTargets.nothingFound,
          PLAN_BATCH
        ),
        PlanningMachine.handlePlanBatchSideEffect(
          dies,
          FindExternalReferenceTargets.nothingFound,
          PLAN_BATCH
        ),
        PlanningMachine.handlePlanBatchSideEffect(
          interrupted,
          FindExternalReferenceTargets.nothingFound,
          PLAN_BATCH
        ),
        PlanningMachine.handlePlanBatchSideEffect(
          unreadable,
          FindExternalReferenceTargets.nothingFound,
          PLAN_BATCH
        ),
      ]).pipe(Effect.provide(layer), Effect.provide(IN_READER_TIME_ZONE))
    )

    // Assert
    expect({
      answers,
      sameSideEffect: answers.map((answer) => answer.answers === PLAN_BATCH),
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      answers: [
        ...Array.from({ length: 3 }, () =>
          Event.PlanningBatchFailed({
            answers: PLAN_BATCH,
            failure: PlanningFailure.MatchingFailed(),
          })
        ),
        Event.PlanningBatchFailed({
          answers: PLAN_BATCH,
          failure: PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }),
        }),
      ],
      sameSideEffect: [true, true, true, true],
      logs: Array.from(
        { length: 4 },
        () => "ERROR The files' records could not be matched against the server"
      ),
    })
  })

  it('should log and answer as timed out a PlanBatch that outlasts the planning time limit', async () => {
    // Arrange — the server never answers a search
    const neverAnswers: FindCandidates.Type<never, never> = () => Effect.never
    const { layer, logSink } = LoggingLayerTest.make()

    // Act
    const answer = await Effect.runPromise(
      Effect.gen(function* () {
        const running = yield* Effect.fork(
          PlanningMachine.handlePlanBatchSideEffect(
            neverAnswers,
            FindExternalReferenceTargets.nothingFound,
            PLAN_BATCH
          )
        )
        yield* TestClock.adjust(PlanningMachine.PLANNING_BATCH_TIME_LIMIT)
        return yield* Fiber.join(running)
      }).pipe(Effect.provide(layer), Effect.provide(TestContext.TestContext))
    )

    // Assert
    expect({
      answer,
      sameSideEffect: answer.answers === PLAN_BATCH,
      logs: logSink.map(({ level, message }) => `${level} ${message}`),
    }).toEqual({
      answer: Event.PlanningBatchFailed({
        answers: PLAN_BATCH,
        failure: PlanningFailure.MatchingTimedOut(),
      }),
      sameSideEffect: true,
      logs: ["ERROR The files' records could not be matched against the server"],
    })
  })
})

describe('PlanningMachine.handleSideEffect', () => {
  it('should read again and plan the batch under the read again’s settings, at the instant the batch was first read, through each side effect’s own handler', async () => {
    // Arrange
    const environment = {
      registry,
      findCandidates: FindCandidates.nothingFound,
      findExternalReferenceTargets: FindExternalReferenceTargets.nothingFound,
    }
    const read = await Effect.runPromise(
      PlanningMachine.handleReadFilesSideEffect(registry, readOf()).pipe(
        Effect.provide(IN_READER_TIME_ZONE)
      )
    )
    const plannedBatch: PlannedBatch = {
      ...(read._tag === 'FilesWereRead' ? read.batch : BATCH_AS_READ),
      readAt: READ_AT,
      plan: planOf([]),
    }
    const {
      destination: readingFilesAgain,
      sideEffects: [readFilesAgain],
    } = PlanningMachine.startReadingFilesAgain(SETTINGS_BY_ID_WITH_VANCOUVER, plannedBatch)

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
      }).pipe(Effect.provide(IN_READER_TIME_ZONE))
    )

    // Assert
    expect(
      Option.map(finished, (outcome) =>
        outcome._tag === 'Finished'
          ? {
              readUnder: outcome.handedOn.fileSets.map(({ settings }) => settings),
              readAt: outcome.handedOn.readAt,
              patients: patientsPlannedIn(outcome.handedOn.plan),
            }
          : outcome._tag
      )
    ).toEqual(
      Option.some({
        readUnder: [LIFELABS_IN_VANCOUVER],
        readAt: READ_AT,
        patients: ['America/Vancouver'],
      })
    )
  })
})
