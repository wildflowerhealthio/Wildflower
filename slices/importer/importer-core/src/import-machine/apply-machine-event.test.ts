// oxlint-disable import/max-dependencies -- folds every machine's events over plans built from testing/'s helpers
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { DateTime, Equal, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ImportPlan, RecordChoice } from '../domain/index.ts'
import { PlanningFailure, PlanningMachine } from '../planning/index.ts'
import { chooseExisting } from '../review/choose-existing.ts'
import { ReviewMachine } from '../review/index.ts'
import { reviewOf } from '../review/review.ts'
import {
  exactMatches,
  prescription,
  sampleServer,
  serverHolding,
  storedTyra,
  storedTyraUnder,
  tyraA,
} from '../testing/import-plan.test-helpers.ts'
import {
  BATCH,
  BATCH_READ_AGAIN,
  LIFELABS_DEFAULT,
  LIFELABS_IN_VANCOUVER,
  lifeLabsSettingsInZone,
  outcomeOf,
  READ_AT,
  REPORT_ID,
  SETTINGS_BY_ID_WITH_VANCOUVER,
} from '../testing/planned-batch.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
import { WriteFailure, WritingMachine } from '../writing/index.ts'
import { apply } from './apply.ts'
import { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'
import {
  afterEvents,
  batchWasPlanned,
  chosenFor,
  DONT_ADD_PRESCRIPTION,
  filesWereRead,
  filesWereReadAgain,
  folded,
  foldOf,
  handledSideEffectsOf,
  WRITE_ASKED,
  keyOf,
  lifeLabsZoneChanged,
  PICKS,
  plannedBatchOf,
  reviewAt,
  planningEvent,
  planningFailed,
  planningWaitingOn,
  readAgainPlannedAs,
  readAndPlannedAs,
  reviewEvent,
  reviewing,
  SETTLED,
  summaryOf,
  tyraB,
  waitingOn,
  writeFailed,
  writeOf,
  writing,
  writingEvent,
} from './import-state.test-helpers.ts'
import { State } from './import-state.ts'
import { SettingsStatus } from './settings-status.ts'

/**
 * Covers a machine's event, through the import's apply, where the import
 * runs that machine, with no server. It pins what follows each machine
 * continuing, finishing and failing, the side effects each gives, and how
 * the answers to the side effects are taken: an answer to a side effect no
 * longer waited on changes nothing. The planned batch is the same object
 * until the plan or its read changes.
 */

/** A plan in which two server Tyras are hers by identifier: her record is left for a reviewer. */
const undecidedTyraPlan = (): ImportPlan.Type =>
  planOf(
    [tyraA, tyraB],
    serverHolding([[keyOf(tyraA), exactMatches(storedTyraUnder('p-1'), storedTyraUnder('p-2'))]])
  )

/** The write failure the server's refusal `outcomes` say. */
const refusal = (...outcomes: Parameters<typeof WriteFailure.fromOutcomes>[0]): WriteFailure.Type =>
  Option.getOrThrow(WriteFailure.fromOutcomes(outcomes))

describe('ImportMachine: the Planning machine at Planning', () => {
  it('should read the picks, plan the batch read, and review the batch once it is planned', () => {
    // Arrange
    const plan = planOf([tyraA, tyraB], sampleServer())

    // Act
    const picked = apply({ state: foldOf([]), event: Event.FilesPicked({ picks: PICKS }) })
    const readFiles = waitingOn(picked.destination, 'ReadFiles')
    const read = apply({
      state: picked.destination,
      event: planningEvent(
        PlanningMachine.Event.FilesWereRead({
          answers: readFiles,
          batch: { ...BATCH, readAt: READ_AT },
        })
      ),
    })
    const planned = apply({
      state: read.destination,
      event: planningEvent(
        PlanningMachine.Event.BatchWasPlanned({
          answers: waitingOn(read.destination, 'PlanBatch'),
          plan,
        })
      ),
    })

    // Assert
    expect({
      readGiven: picked.sideEffects,
      readPhase: picked.destination._tag,
      planBatchGiven: read.sideEffects,
      planBatchPhase: read.destination._tag,
      planned: summaryOf(planned.destination),
      plannedGives: planned.sideEffects,
      plannedBatch: plannedBatchOf(planned.destination),
    }).toEqual({
      readGiven: [
        SideEffect.PlanningMachine({
          sideEffect: PlanningMachine.SideEffect.ReadFiles({ picks: PICKS }),
        }),
      ],
      readPhase: 'Planning',
      planBatchGiven: [
        SideEffect.PlanningMachine({
          sideEffect: PlanningMachine.SideEffect.PlanBatch({
            batch: { ...BATCH, readAt: READ_AT },
          }),
        }),
      ],
      planBatchPhase: 'Planning',
      planned: SETTLED,
      plannedGives: [],
      plannedBatch: { ...BATCH, readAt: READ_AT, plan },
    })
  })

  it('should be at Failed, with why, when reading the files fails, and when planning the batch fails', () => {
    // Arrange
    const picked = foldOf([Event.FilesPicked({ picks: PICKS })])
    const planningBatch = filesWereRead(picked)

    // Act
    const readingFilesFailed = apply({
      state: picked,
      event: planningEvent(
        PlanningMachine.Event.ReadingFilesFailed({
          answers: waitingOn(picked, 'ReadFiles'),
          failure: PlanningFailure.ReadingTimedOut(),
        })
      ),
    })
    const planningBatchFailed = apply({
      state: planningBatch,
      event: planningEvent(
        PlanningMachine.Event.PlanningBatchFailed({
          answers: waitingOn(planningBatch, 'PlanBatch'),
          failure: PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }),
        })
      ),
    })

    // Assert
    expect(
      [readingFilesFailed, planningBatchFailed].map(({ destination, sideEffects }) => ({
        phase: destination,
        sideEffects,
      }))
    ).toEqual([
      { phase: State.Failed({ failure: PlanningFailure.ReadingTimedOut() }), sideEffects: [] },
      {
        phase: State.Failed({
          failure: PlanningFailure.StoredRecordUnreadable({ storedLiteral: 'Patient/ann' }),
        }),
        sideEffects: [],
      },
    ])
  })

  it('should review the batch as read under the formats’ default settings, a settings change while it is read or planned changing nothing', () => {
    // Arrange
    const changedWhileReading = afterEvents(foldOf([Event.FilesPicked({ picks: PICKS })]), [
      lifeLabsZoneChanged(),
    ])
    const changedWhilePlanning = afterEvents(
      filesWereRead(foldOf([Event.FilesPicked({ picks: PICKS })])),
      [lifeLabsZoneChanged()]
    )

    // Act
    const landed = [changedWhileReading, changedWhilePlanning].map((state) =>
      readAndPlannedAs(state, planOf([tyraA, tyraB]))
    )

    // Assert
    expect(
      landed.map((state) => ({
        settingsStatus: summaryOf(state).settingsStatus,
        readUnder: plannedBatchOf(state).fileSets.map(({ settings }) => settings),
      }))
    ).toEqual(
      Array.from({ length: 2 }, () => ({
        settingsStatus: Option.some(SettingsStatus.Applied()),
        readUnder: [LIFELABS_DEFAULT],
      }))
    )
  })
})

describe('ImportMachine: a phase its machine continues at', () => {
  it('should be built by its constructor, a Data value, for the Planning machine at Planning and at Reviewing and the Review machine', () => {
    // Arrange
    const picked = foldOf([Event.FilesPicked({ picks: PICKS })])
    const readAgainAsked = afterEvents(reviewing(), [Event.ReadAgainAsked()])

    // Act
    const continued = [
      filesWereRead(picked),
      filesWereReadAgain(readAgainAsked),
      apply({ state: reviewing(), event: DONT_ADD_PRESCRIPTION }).destination,
    ]

    // Assert
    expect(continued.map((state) => ({ tag: state._tag, isData: Equal.isEqual(state) }))).toEqual([
      { tag: 'Planning', isData: true },
      { tag: 'Reviewing', isData: true },
      { tag: 'Reviewing', isData: true },
    ])
  })
})

describe('ImportMachine: an answer to a side effect no longer waited on', () => {
  it('should change nothing at Planning: a read that starting over and picking the same files again overtook', () => {
    // Arrange — the second read is equal to the first, but not the same object
    const first = foldOf([Event.FilesPicked({ picks: PICKS })])
    const overtaken = waitingOn(first, 'ReadFiles')
    const second = afterEvents(first, [Event.StartedOver(), Event.FilesPicked({ picks: PICKS })])

    // Act
    const answered = folded(second, [
      planningEvent(
        PlanningMachine.Event.FilesWereRead({
          answers: overtaken,
          batch: { ...BATCH, readAt: READ_AT },
        })
      ),
      planningEvent(
        PlanningMachine.Event.ReadingFilesFailed({
          answers: overtaken,
          failure: PlanningFailure.FilesNotRead(),
        })
      ),
    ])

    // Assert
    expect({
      equalSideEffects: waitingOn(second, 'ReadFiles'),
      unchanged: answered.destination === second,
      sideEffects: answered.sideEffects,
    }).toEqual({ equalSideEffects: overtaken, unchanged: true, sideEffects: [] })
  })

  it('should change nothing at Planning: a PlanBatch that starting over overtook', () => {
    // Arrange
    const first = filesWereRead(foldOf([Event.FilesPicked({ picks: PICKS })]))
    const overtaken = waitingOn(first, 'PlanBatch')
    const second = filesWereRead(
      afterEvents(first, [Event.StartedOver(), Event.FilesPicked({ picks: PICKS })])
    )

    // Act
    const answered = folded(second, [
      planningEvent(
        PlanningMachine.Event.BatchWasPlanned({ answers: overtaken, plan: planOf([tyraA]) })
      ),
      planningEvent(
        PlanningMachine.Event.PlanningBatchFailed({
          answers: overtaken,
          failure: PlanningFailure.MatchingFailed(),
        })
      ),
    ])

    // Assert
    expect({
      equalSideEffects: waitingOn(second, 'PlanBatch'),
      unchanged: answered.destination === second,
      sideEffects: answered.sideEffects,
    }).toEqual({ equalSideEffects: overtaken, unchanged: true, sideEffects: [] })
  })

  it('should change nothing at Reviewing: an answer to a ReadFiles and a PlanBatch already answered', () => {
    // Arrange
    const picked = foldOf([Event.FilesPicked({ picks: PICKS })])
    const read = waitingOn(picked, 'ReadFiles')
    const planningBatch = filesWereRead(picked)
    const planBatch = waitingOn(planningBatch, 'PlanBatch')
    const reviewed = batchWasPlanned(planningBatch, planOf([tyraA, tyraB]))

    // Act
    const answered = folded(reviewed, [
      planningEvent(
        PlanningMachine.Event.FilesWereRead({
          answers: read,
          batch: { ...BATCH, readAt: READ_AT },
        })
      ),
      planningEvent(
        PlanningMachine.Event.BatchWasPlanned({ answers: planBatch, plan: planOf([tyraA]) })
      ),
      planningEvent(
        PlanningMachine.Event.PlanningBatchFailed({
          answers: planBatch,
          failure: PlanningFailure.MatchingFailed(),
        })
      ),
    ])

    // Assert
    expect({
      unchanged: answered.destination === reviewed,
      sideEffects: answered.sideEffects,
    }).toEqual({
      unchanged: true,
      sideEffects: [],
    })
  })

  it('should change nothing when an aborted read or read again answers: at Picking once started over, and at Planning once files are picked again', () => {
    // Arrange — a read at Planning and a read again at Reviewing, each aborted by starting over and by new picks
    const planning = foldOf([Event.FilesPicked({ picks: PICKS })])
    const readingAgain = afterEvents(reviewing(), [Event.ReadAgainAsked()])
    const reads = [
      { read: planning, aborted: waitingOn(planning, 'ReadFiles') },
      { read: readingAgain, aborted: waitingOn(readingAgain, 'ReadFilesAgain') },
    ]
    const abortedReads = reads.flatMap(({ read, aborted }) =>
      [Event.StartedOver(), Event.FilesPicked({ picks: PICKS })].map((aborting) => ({
        afterAbort: apply({ state: read, event: aborting }).destination,
        answer: planningEvent(
          PlanningMachine.Event.ReadingFilesFailed({
            answers: aborted,
            failure: PlanningFailure.FilesNotRead(),
          })
        ),
      }))
    )

    // Act
    const answered = abortedReads.map(({ afterAbort, answer }) => {
      const { destination, sideEffects } = apply({ state: afterAbort, event: answer })
      return { phase: afterAbort._tag, unchanged: destination === afterAbort, sideEffects }
    })

    // Assert
    expect(answered).toEqual([
      { phase: 'Picking', unchanged: true, sideEffects: [] },
      { phase: 'Planning', unchanged: true, sideEffects: [] },
      { phase: 'Picking', unchanged: true, sideEffects: [] },
      { phase: 'Planning', unchanged: true, sideEffects: [] },
    ])
  })

  it('should change nothing at Picking: a write’s answer once the import has started over', () => {
    // Arrange
    const whileWriting = writing(reviewing())
    const write = writeOf(whileWriting)
    const startedOver = apply({ state: whileWriting, event: Event.StartedOver() }).destination

    // Act
    const answered = folded(startedOver, [
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: write })),
      writingEvent(
        WritingMachine.Event.WritingResourcesFailed({
          answers: write,
          failure: WriteFailure.Unanswered(),
        })
      ),
    ])

    // Assert
    expect({
      phase: startedOver._tag,
      unchanged: answered.destination === startedOver,
      sideEffects: answered.sideEffects,
    }).toEqual({ phase: 'Picking', unchanged: true, sideEffects: [] })
  })

  it('should change nothing at Writing: the answer to an earlier write, equal to the one it waits on', () => {
    // Arrange
    const firstWrite = writing(reviewing())
    const overtaken = writeOf(firstWrite)
    const secondWrite = writing(writeFailed(firstWrite, WriteFailure.Unanswered()))

    // Act
    const answered = folded(secondWrite, [
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: overtaken })),
      writingEvent(
        WritingMachine.Event.WritingResourcesFailed({
          answers: overtaken,
          failure: WriteFailure.Unanswered(),
        })
      ),
    ])

    // Assert
    expect({
      equalSideEffects: writeOf(secondWrite),
      unchanged: answered.destination === secondWrite,
      sideEffects: answered.sideEffects,
    }).toEqual({ equalSideEffects: overtaken, unchanged: true, sideEffects: [] })
  })
})

describe('ImportMachine: the Review machine: the reviewer’s choices', () => {
  it('should take a choice and a reset while reviewing, with no side effect', () => {
    // Arrange
    const before = reviewing()

    // Act
    const chosen = apply({ state: before, event: DONT_ADD_PRESCRIPTION })
    const reset = apply({
      state: chosen.destination,
      event: reviewEvent(ReviewMachine.Event.ChoicesReset({ keys: [keyOf(prescription)] })),
    })

    // Assert
    expect({
      chosen: [
        chosenFor(chosen.destination, prescription),
        chosenFor(reset.destination, prescription),
      ],
      sideEffects: [...chosen.sideEffects, ...reset.sideEffects],
    }).toEqual({ chosen: [Option.some(RecordChoice.DontAdd()), Option.none()], sideEffects: [] })
  })

  it('should merge a record into the existing record picked for it by the rule for a picked record', () => {
    // Arrange
    const before = reviewing()
    const { plan } = plannedBatchOf(before)
    const picked = storedTyraUnder('p-9')

    // Act
    const merged = apply({
      state: before,
      event: reviewEvent(
        ReviewMachine.Event.ExistingRecordPicked({ key: keyOf(tyraA), existing: picked })
      ),
    }).destination

    // Assert
    expect(plannedBatchOf(merged).plan).toEqual(
      Option.getOrThrow(chooseExisting(plan, keyOf(tyraA), picked))
    )
  })

  it('should give back the same state for an existing record picked for a record the plan holds no entry for', () => {
    // Arrange
    const before = reviewing(planOf([tyraA]))

    // Act
    const picked = apply({
      state: before,
      event: reviewEvent(
        ReviewMachine.Event.ExistingRecordPicked({
          key: keyOf(prescription),
          existing: storedTyra,
        })
      ),
    })

    // Assert
    expect(picked.destination).toBe(before)
  })

  it('should put a reviewer’s edit on the plan while reviewing, with no side effect', () => {
    // Arrange
    const before = reviewing()
    const { plan } = plannedBatchOf(before)
    const edit = Option.some(storedTyraUnder('p-9'))

    // Act
    const edited = apply({
      state: before,
      event: reviewEvent(ReviewMachine.Event.RecordEditSet({ key: keyOf(tyraA), edit })),
    })

    // Assert
    expect({
      plan: plannedBatchOf(edited.destination).plan,
      sideEffects: edited.sideEffects,
    }).toEqual({ plan: ImportPlan.setEdit(plan, keyOf(tyraA), edit), sideEffects: [] })
  })
})

describe('ImportMachine: the Planning machine at Reviewing: the read again', () => {
  it('should plan the batch read again under its settings at the instant the files were first read', () => {
    // Arrange
    const readingAgain = apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination
    const readFilesAgain = waitingOn(readingAgain, 'ReadFilesAgain')

    // Act
    const read = apply({
      state: readingAgain,
      event: planningEvent(
        PlanningMachine.Event.FilesWereReadAgain({
          answers: readFilesAgain,
          batch: { ...BATCH_READ_AGAIN, readAt: readFilesAgain.batch.readAt },
        })
      ),
    })

    // Assert
    const planBatch = PlanningMachine.SideEffect.PlanBatch({
      batch: { ...BATCH_READ_AGAIN, readAt: READ_AT },
    })
    expect({
      sideEffects: read.sideEffects,
      settingsStatus: summaryOf(read.destination).settingsStatus,
      waitsOnWhatItGave:
        Option.getOrNull(planningWaitingOn(read.destination)) ===
        handledSideEffectsOf(read).map(({ sideEffect }) => sideEffect)[0],
    }).toEqual({
      sideEffects: [SideEffect.PlanningMachine({ sideEffect: planBatch })],
      settingsStatus: Option.some(SettingsStatus.ReadingAgain()),
      waitsOnWhatItGave: true,
    })
  })

  it('should drop a read again when the settings change back to those the file set was read under, its answer then changing nothing', () => {
    // Arrange — the settings change back to the default while the read again runs
    const readingAgain = afterEvents(reviewing(), [lifeLabsZoneChanged()])
    const readFilesAgain = waitingOn(readingAgain, 'ReadFilesAgain')
    const setBack = afterEvents(readingAgain, [lifeLabsZoneChanged(LIFELABS_DEFAULT)])

    // Act
    const answered = apply({
      state: setBack,
      event: planningEvent(
        PlanningMachine.Event.FilesWereReadAgain({
          answers: readFilesAgain,
          batch: { ...BATCH_READ_AGAIN, readAt: readFilesAgain.batch.readAt },
        })
      ),
    })

    // Assert
    expect({
      summary: summaryOf(setBack),
      unchanged: answered.destination === setBack,
      sideEffects: answered.sideEffects,
    }).toEqual({ summary: SETTLED, unchanged: true, sideEffects: [] })
  })

  it('should keep a choice made while the files are read again on the batch read again', () => {
    // Arrange
    const readingAgain = afterEvents(reviewing(), [lifeLabsZoneChanged(), DONT_ADD_PRESCRIPTION])

    // Act
    const landed = readAgainPlannedAs(readingAgain, planOf([tyraA, prescription, tyraB]))

    // Assert
    expect({
      chosen: chosenFor(landed, prescription),
      summary: summaryOf(landed),
      fileSets: plannedBatchOf(landed).fileSets,
      readAt: plannedBatchOf(landed).readAt,
    }).toEqual({
      chosen: Option.some(RecordChoice.DontAdd()),
      summary: SETTLED,
      fileSets: BATCH_READ_AGAIN.fileSets,
      readAt: READ_AT,
    })
  })

  it('should keep the keys of the choices a read again could not carry over until the next choice', () => {
    // Arrange
    const readingAgain = afterEvents(reviewing(), [DONT_ADD_PRESCRIPTION, lifeLabsZoneChanged()])
    const landed = readAgainPlannedAs(readingAgain, planOf([tyraA, tyraB], sampleServer()))

    // Act
    const chosenAfter = apply({
      state: landed,
      event: reviewEvent(
        ReviewMachine.Event.ChoiceMade({
          keys: [keyOf(tyraA)],
          choice: RecordChoice.SaveAsNewRecord(),
        })
      ),
    }).destination

    // Assert
    expect([
      summaryOf(landed).choicesNotCarriedOver,
      summaryOf(chosenAfter).choicesNotCarriedOver,
    ]).toEqual([[keyOf(prescription)], []])
  })

  it('should read again under the second of two overlapping changes, aborting the first, whose answer changes nothing', () => {
    // Arrange
    const firstChange = apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination
    const overtaken = waitingOn(firstChange, 'ReadFilesAgain')
    const secondChange = apply({ state: firstChange, event: Event.ReadAgainAsked() })

    // Act
    const afterOvertaken = folded(secondChange.destination, [
      planningEvent(
        PlanningMachine.Event.FilesWereReadAgain({
          answers: overtaken,
          batch: { ...BATCH, readAt: READ_AT },
        })
      ),
      planningEvent(
        PlanningMachine.Event.ReadingFilesFailed({
          answers: overtaken,
          failure: PlanningFailure.FilesNotRead(),
        })
      ),
    ])
    const landed = readAgainPlannedAs(afterOvertaken.destination, planOf([tyraA, tyraB]))

    // Assert
    expect({
      secondGave: secondChange.sideEffects,
      equalSideEffects: waitingOn(secondChange.destination, 'ReadFilesAgain'),
      overtakenDropped:
        afterOvertaken.destination === secondChange.destination &&
        afterOvertaken.sideEffects.length === 0,
      settingsStatus: summaryOf(landed).settingsStatus,
      readUnder: plannedBatchOf(landed).fileSets.map(({ settings }) => settings),
    }).toEqual({
      secondGave: [
        new Machine.AbortRunning(),
        SideEffect.PlanningMachine({ sideEffect: overtaken }),
      ],
      equalSideEffects: overtaken,
      overtakenDropped: true,
      settingsStatus: Option.some(SettingsStatus.Applied()),
      readUnder: [LIFELABS_IN_VANCOUVER],
    })
  })

  it('should drop a read again’s PlanBatch that a later change overtook', () => {
    // Arrange
    const planningBatchAgain = filesWereReadAgain(
      apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination
    )
    const overtaken = waitingOn(planningBatchAgain, 'PlanBatch')
    const askedAgain = apply({
      state: planningBatchAgain,
      event: Event.ReadAgainAsked(),
    }).destination

    // Act
    const answered = folded(askedAgain, [
      planningEvent(
        PlanningMachine.Event.BatchWasPlanned({ answers: overtaken, plan: planOf([tyraA]) })
      ),
      planningEvent(
        PlanningMachine.Event.PlanningBatchFailed({
          answers: overtaken,
          failure: PlanningFailure.MatchingFailed(),
        })
      ),
    ])

    // Assert
    expect({
      unchanged: answered.destination === askedAgain,
      sideEffects: answered.sideEffects,
    }).toEqual({ unchanged: true, sideEffects: [] })
  })

  it('should keep the plan, the settings and the last write’s failure when a read again fails, and hold the side effect that failed and why: the read, or the plan', () => {
    // Arrange
    const unanswered = writeFailed(writing(reviewing()), WriteFailure.Unanswered())
    const before = afterEvents(unanswered, [DONT_ADD_PRESCRIPTION])
    const changed = apply({ state: before, event: lifeLabsZoneChanged() }).destination
    const planningBatchAgain = filesWereReadAgain(changed)
    const readFilesAgain = waitingOn(changed, 'ReadFilesAgain')
    const planBatch = waitingOn(planningBatchAgain, 'PlanBatch')

    // Act
    const failedAgain = [
      apply({
        state: changed,
        event: planningEvent(
          PlanningMachine.Event.ReadingFilesFailed({
            answers: waitingOn(changed, 'ReadFilesAgain'),
            failure: PlanningFailure.ReadingTimedOut(),
          })
        ),
      }).destination,
      apply({
        state: planningBatchAgain,
        event: planningEvent(
          PlanningMachine.Event.PlanningBatchFailed({
            answers: waitingOn(planningBatchAgain, 'PlanBatch'),
            failure: PlanningFailure.MatchingTimedOut(),
          })
        ),
      }).destination,
    ]

    // Assert
    expect(
      failedAgain.map((state) => ({
        summary: summaryOf(state),
        sameReview: reviewAt(state) === reviewAt(before),
        requestedSettings: state._tag === 'Reviewing' ? state.requestedSettings : null,
      }))
    ).toEqual(
      [
        { sideEffect: readFilesAgain, failure: PlanningFailure.ReadingTimedOut() },
        { sideEffect: planBatch, failure: PlanningFailure.MatchingTimedOut() },
      ].map((held) => ({
        summary: {
          ...SETTLED,
          settingsStatus: Option.some(
            SettingsStatus.NotApplied({
              fileSetIds: [REPORT_ID],
              readAgainFailure: Option.some(held.failure),
            })
          ),
          lastReadAgainFailure: Option.some(held),
          lastWriteFailure: Option.some(WriteFailure.Unanswered()),
        },
        sameReview: true,
        requestedSettings: SETTINGS_BY_ID_WITH_VANCOUVER,
      }))
    )
  })

  it('should keep a read again’s failure through a choice, and clear it when the next read again starts, asked or by a settings change', () => {
    // Arrange
    const failedAgain = planningFailed(
      apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination
    )

    // Act
    const afterChoice = afterEvents(failedAgain, [DONT_ADD_PRESCRIPTION])
    const askedAgain = apply({ state: failedAgain, event: Event.ReadAgainAsked() }).destination
    const changedAgain = apply({ state: failedAgain, event: lifeLabsZoneChanged() }).destination

    // Assert
    expect(
      [failedAgain, afterChoice, askedAgain, changedAgain].map((state) =>
        Option.isSome(summaryOf(state).lastReadAgainFailure)
      )
    ).toEqual([true, true, false, false])
  })

  it('should say no read again’s failure of settings changed while a write is sent after one failed: nothing was read under them', () => {
    // Arrange — a read again under Vancouver failed, and a write was asked
    const readAgainAsked = apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination
    const readFilesAgain = waitingOn(readAgainAsked, 'ReadFilesAgain')
    const whileWriting = writing(planningFailed(readAgainAsked))

    // Act
    const changedWhileWriting = afterEvents(whileWriting, [
      lifeLabsZoneChanged(lifeLabsSettingsInZone(DateTime.zoneUnsafeMakeNamed('America/Halifax'))),
    ])
    const afterWriteFailed = writeFailed(changedWhileWriting, WriteFailure.Unanswered())

    // Assert — the failure is still held, and said of neither state
    const notApplied = Option.some(
      SettingsStatus.NotApplied({ fileSetIds: [REPORT_ID], readAgainFailure: Option.none() })
    )
    expect([changedWhileWriting, afterWriteFailed].map(summaryOf)).toEqual([
      {
        ...SETTLED,
        phase: 'Writing',
        settingsStatus: notApplied,
        lastReadAgainFailure: Option.some({
          sideEffect: readFilesAgain,
          failure: PlanningFailure.FilesNotRead(),
        }),
        waitingOn: Option.some('WriteResources'),
      },
      {
        ...SETTLED,
        settingsStatus: notApplied,
        lastReadAgainFailure: Option.some({
          sideEffect: readFilesAgain,
          failure: PlanningFailure.FilesNotRead(),
        }),
        lastWriteFailure: Option.some(WriteFailure.Unanswered()),
      },
    ])
  })

  it('should keep a read again’s failure while a write is sent after it, and when that write fails', () => {
    // Arrange
    const readAgainAsked = apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination
    const readFilesAgain = waitingOn(readAgainAsked, 'ReadFilesAgain')
    const failedAgain = planningFailed(readAgainAsked)

    // Act
    const whileWriting = writing(failedAgain)
    const afterWriteFailed = writeFailed(whileWriting, WriteFailure.Unanswered())

    // Assert
    const notApplied = Option.some(
      SettingsStatus.NotApplied({
        fileSetIds: [REPORT_ID],
        readAgainFailure: Option.some(PlanningFailure.FilesNotRead()),
      })
    )
    expect([whileWriting, afterWriteFailed].map(summaryOf)).toEqual([
      {
        ...SETTLED,
        phase: 'Writing',
        settingsStatus: notApplied,
        lastReadAgainFailure: Option.some({
          sideEffect: readFilesAgain,
          failure: PlanningFailure.FilesNotRead(),
        }),
        waitingOn: Option.some('WriteResources'),
      },
      {
        ...SETTLED,
        settingsStatus: notApplied,
        lastReadAgainFailure: Option.some({
          sideEffect: readFilesAgain,
          failure: PlanningFailure.FilesNotRead(),
        }),
        lastWriteFailure: Option.some(WriteFailure.Unanswered()),
      },
    ])
  })
})

describe('ImportMachine: the Review machine and the Writing machine: writing', () => {
  it('should not write while the files are read again, nor a write that is blocked or writes nothing', () => {
    // Arrange
    const readingAgain = apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination
    const blocked = reviewing(undecidedTyraPlan())
    const nothingToWrite = apply({
      state: reviewing(planOf([tyraA, tyraB])),
      event: reviewEvent(
        ReviewMachine.Event.ChoiceMade({ keys: [keyOf(tyraA)], choice: RecordChoice.DontAdd() })
      ),
    }).destination
    const before = [readingAgain, blocked, nothingToWrite]

    // Act
    const asked = before.map((state) => apply({ state, event: WRITE_ASKED }))

    // Assert
    expect(
      asked.map(({ destination, sideEffects }, index) => ({
        same: destination === before[index],
        sideEffects,
      }))
    ).toEqual(Array.from({ length: 3 }, () => ({ same: true, sideEffects: [] })))
  })

  it('should say the settings not applied, with no read again’s failure, when they change while a write is sent and the write fails', () => {
    // Arrange
    const changedWhileWriting = afterEvents(writing(reviewing()), [lifeLabsZoneChanged()])

    // Act
    const afterWriteFailed = writeFailed(changedWhileWriting, WriteFailure.Unanswered())

    // Assert
    expect(summaryOf(afterWriteFailed)).toEqual({
      ...SETTLED,
      settingsStatus: Option.some(
        SettingsStatus.NotApplied({ fileSetIds: [REPORT_ID], readAgainFailure: Option.none() })
      ),
      lastWriteFailure: Option.some(WriteFailure.Unanswered()),
    })
  })

  it('should give a WriteResources with the ready write’s resources when a write is asked, and be done once every entry is accepted', () => {
    // Arrange
    const before = reviewing()
    const plannedBatch = plannedBatchOf(before)
    const { write } = reviewOf(plannedBatch)

    // Act
    const asked = apply({ state: before, event: WRITE_ASKED })
    const finished = apply({
      state: asked.destination,
      event: writingEvent(
        WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(asked.destination) })
      ),
    })

    // Assert
    expect({
      sideEffects: asked.sideEffects,
      phase: asked.destination._tag,
      sameReview: reviewAt(asked.destination) === reviewAt(before),
      done: finished.destination,
      doneGives: finished.sideEffects,
    }).toEqual({
      sideEffects: [
        SideEffect.WritingMachine({
          sideEffect: WritingMachine.SideEffect.WriteResources({
            resources: write._tag === 'Ready' ? write.resources : [],
            derivedLiteralsCreated: write._tag === 'Ready' ? write.derivedLiteralsCreated : [],
          }),
        }),
      ],
      phase: 'Writing',
      sameReview: true,
      done: State.Done({
        reviewing: { review: reviewAt(before), choicesNotCarriedOver: [], editsNotCarriedOver: [] },
      }),
      doneGives: [],
    })
  })

  it('should go back to reviewing with the write’s failure, kept through a later choice and a read again', () => {
    // Arrange
    const whileWriting = writing(reviewing())
    const refused = refusal(outcomeOf('400 Bad Request', false))

    // Act
    const afterRefusal = writeFailed(whileWriting, refused)
    const afterUnanswered = writeFailed(whileWriting, WriteFailure.Unanswered())
    const afterChoiceAndReadAgain = afterEvents(afterRefusal, [
      DONT_ADD_PRESCRIPTION,
      lifeLabsZoneChanged(),
    ])
    const afterReadAgainLanded = readAgainPlannedAs(afterChoiceAndReadAgain, planOf([tyraA]))

    // Assert
    expect(
      [afterRefusal, afterUnanswered, afterChoiceAndReadAgain, afterReadAgainLanded].map(
        (state) => summaryOf(state).lastWriteFailure
      )
    ).toEqual([
      Option.some(refused),
      Option.some(WriteFailure.Unanswered()),
      Option.some(refused),
      Option.some(refused),
    ])
  })
})

describe('ImportMachine: the planned batch', () => {
  it('should hold the plan a choice makes in a new planned batch, read as before', () => {
    // Arrange
    const before = reviewing()

    // Act
    const chosen = apply({ state: before, event: DONT_ADD_PRESCRIPTION }).destination

    // Assert
    const { plan, ...read } = plannedBatchOf(before)
    expect(plannedBatchOf(chosen)).toEqual({
      ...read,
      plan: ImportPlan.choose(plan, [keyOf(prescription)], RecordChoice.DontAdd()),
    })
    expect(reviewAt(chosen)).not.toBe(reviewAt(before))
  })

  it('should give the same review across events that change neither the plan nor its read, a failed write among them', () => {
    // Arrange
    const before = reviewing()
    const whileWriting = writing(before)

    // Act
    const unanswered = writeFailed(whileWriting, WriteFailure.Unanswered())
    const askedAgain = apply({ state: unanswered, event: Event.ReadAgainAsked() }).destination
    const failedAgain = apply({
      state: askedAgain,
      event: planningEvent(
        PlanningMachine.Event.ReadingFilesFailed({
          answers: waitingOn(askedAgain, 'ReadFilesAgain'),
          failure: PlanningFailure.FilesNotRead(),
        })
      ),
    }).destination
    const changed = apply({ state: failedAgain, event: lifeLabsZoneChanged() }).destination

    // Assert
    expect(
      [whileWriting, unanswered, askedAgain, failedAgain, changed].map(
        (state) => reviewAt(state) === reviewAt(before)
      )
    ).toEqual([true, true, true, true, true])
  })
})
