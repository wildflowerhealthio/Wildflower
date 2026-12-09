// oxlint-disable import/max-dependencies -- folds every machine's events over plans built from testing/'s helpers
import { DateTime, Equal, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ImportPlan, RecordChoice } from '../domain/index.ts'
import { defaultFormatSettings } from '../formats/index.ts'
import { PlanningMachine } from '../planning/index.ts'
import { chooseExisting } from '../review/choose-existing.ts'
import { ReviewMachine, reviewOf } from '../review/index.ts'
import {
  candidate,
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
  outcomeOf,
  READ_AT,
  SETTINGS_WITH_VANCOUVER,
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
import { Phase } from './import-state.ts'
import { ReadAgainFailure, SettingsStatus } from './settings-status.ts'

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
    serverHolding([
      [
        keyOf(tyraA),
        [
          candidate(storedTyraUnder('p-1'), 'certain', 'identifier'),
          candidate(storedTyraUnder('p-2'), 'certain', 'identifier'),
        ],
      ],
    ])
  )

/** The write failure the server's refusal `outcomes` say. */
const refusal = (...outcomes: Parameters<typeof WriteFailure.fromOutcomes>[0]): WriteFailure.Type =>
  Option.getOrThrow(WriteFailure.fromOutcomes(outcomes))

describe('ImportMachine: the Planning machine at Planning', () => {
  it('should read the picks under the settings as set, plan the batch read, and review the batch once it is planned', () => {
    // Arrange
    const plan = planOf([tyraA, tyraB], sampleServer())
    const changed = foldOf([lifeLabsZoneChanged()])

    // Act
    const picked = apply({ state: changed, event: Event.FilesPicked({ picks: PICKS }) })
    const readFiles = waitingOn(picked.destination, 'ReadFiles')
    const read = apply({
      state: picked.destination,
      event: planningEvent(
        PlanningMachine.Event.FilesWereRead({
          answers: readFiles,
          batch: { batchCopies: BATCH, settings: readFiles.settings, readAt: READ_AT },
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
      readPhase: picked.destination.phase._tag,
      matchGiven: read.sideEffects,
      matchPhase: read.destination.phase._tag,
      planned: summaryOf(planned.destination),
      plannedGives: planned.sideEffects,
      plannedBatch: plannedBatchOf(planned.destination),
    }).toEqual({
      readGiven: [
        SideEffect.PlanningMachine({
          sideEffect: PlanningMachine.SideEffect.ReadFiles({
            picks: PICKS,
            settings: SETTINGS_WITH_VANCOUVER,
          }),
        }),
      ],
      readPhase: 'Planning',
      matchGiven: [
        SideEffect.PlanningMachine({
          sideEffect: PlanningMachine.SideEffect.PlanBatch({
            batch: { batchCopies: BATCH, settings: SETTINGS_WITH_VANCOUVER, readAt: READ_AT },
          }),
        }),
      ],
      matchPhase: 'Planning',
      planned: SETTLED,
      plannedGives: [],
      plannedBatch: {
        batchCopies: BATCH,
        settings: SETTINGS_WITH_VANCOUVER,
        readAt: READ_AT,
        plan,
      },
    })
  })

  it('should be at Failed when reading the files fails, and when planning the batch fails', () => {
    // Arrange
    const picked = foldOf([Event.FilesPicked({ picks: PICKS })])
    const planningBatch = filesWereRead(picked)

    // Act
    const readingFilesFailed = apply({
      state: picked,
      event: planningEvent(
        PlanningMachine.Event.ReadingFilesFailed({ answers: waitingOn(picked, 'ReadFiles') })
      ),
    })
    const planningBatchFailed = apply({
      state: planningBatch,
      event: planningEvent(
        PlanningMachine.Event.PlanningBatchFailed({
          answers: waitingOn(planningBatch, 'PlanBatch'),
        })
      ),
    })

    // Assert
    expect(
      [readingFilesFailed, planningBatchFailed].map(({ destination, sideEffects }) => ({
        phase: destination.phase,
        sideEffects,
      }))
    ).toEqual([
      { phase: Phase.Failed(), sideEffects: [] },
      { phase: Phase.Failed(), sideEffects: [] },
    ])
  })

  it('should review the batch as read under the settings of its read, when the settings change while it is read or planned', () => {
    // Arrange
    const changedWhileReading = afterEvents(foldOf([Event.FilesPicked({ picks: PICKS })]), [
      lifeLabsZoneChanged(),
    ])
    const changedWhileMatching = afterEvents(
      filesWereRead(foldOf([Event.FilesPicked({ picks: PICKS })])),
      [lifeLabsZoneChanged()]
    )

    // Act
    const landed = [changedWhileReading, changedWhileMatching].map((state) =>
      readAndPlannedAs(state, planOf([tyraA, tyraB]))
    )

    // Assert
    expect(
      landed.map((state) => ({
        settingsStatus: summaryOf(state).settingsStatus,
        readUnder: plannedBatchOf(state).settings,
      }))
    ).toEqual(
      Array.from({ length: 2 }, () => ({
        settingsStatus: Option.some(
          SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'], readAgainFailure: Option.none() })
        ),
        readUnder: defaultFormatSettings,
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
    expect(
      continued.map(({ phase }) => ({ tag: phase._tag, isData: Equal.isEqual(phase) }))
    ).toEqual([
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
          batch: { batchCopies: BATCH, settings: overtaken.settings, readAt: READ_AT },
        })
      ),
      planningEvent(PlanningMachine.Event.ReadingFilesFailed({ answers: overtaken })),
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
      planningEvent(PlanningMachine.Event.PlanningBatchFailed({ answers: overtaken })),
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
          batch: { batchCopies: BATCH, settings: read.settings, readAt: READ_AT },
        })
      ),
      planningEvent(
        PlanningMachine.Event.BatchWasPlanned({ answers: planBatch, plan: planOf([tyraA]) })
      ),
      planningEvent(PlanningMachine.Event.PlanningBatchFailed({ answers: planBatch })),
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
      phase: startedOver.phase._tag,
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
          batch: {
            batchCopies: BATCH_READ_AGAIN,
            settings: readFilesAgain.settings,
            readAt: readFilesAgain.batch.readAt,
          },
        })
      ),
    })

    // Assert
    const planBatch = PlanningMachine.SideEffect.PlanBatch({
      batch: { batchCopies: BATCH_READ_AGAIN, settings: SETTINGS_WITH_VANCOUVER, readAt: READ_AT },
    })
    expect({
      sideEffects: read.sideEffects,
      settingsStatus: summaryOf(read.destination).settingsStatus,
      waitsOnWhatItGave:
        Option.getOrNull(planningWaitingOn(read.destination)) ===
        read.sideEffects.map(({ sideEffect }) => sideEffect)[0],
    }).toEqual({
      sideEffects: [SideEffect.PlanningMachine({ sideEffect: planBatch })],
      settingsStatus: Option.some(SettingsStatus.ReadingAgain()),
      waitsOnWhatItGave: true,
    })
  })

  it('should overtake a read again with the settings changed back to those the batch was read under, reading no format again and planning the batch under them', () => {
    // Arrange — the settings change back to the default while the read again runs
    const readingAgain = afterEvents(reviewing(), [
      lifeLabsZoneChanged(),
      Event.SettingsChanged({
        format: 'lifelabs-pdf',
        formatSettings: defaultFormatSettings['lifelabs-pdf'],
      }),
    ])

    const readFilesAgain = waitingOn(readingAgain, 'ReadFilesAgain')

    // Act
    const read = apply({
      state: readingAgain,
      event: planningEvent(
        PlanningMachine.Event.FilesWereReadAgain({
          answers: readFilesAgain,
          batch: {
            batchCopies: BATCH_READ_AGAIN,
            settings: readFilesAgain.settings,
            readAt: readFilesAgain.batch.readAt,
          },
        })
      ),
    })

    // Assert
    expect({
      readAgain: readFilesAgain,
      planBatch: read.sideEffects.map(({ sideEffect }) => sideEffect),
    }).toEqual({
      readAgain: PlanningMachine.SideEffect.ReadFilesAgain({
        batch: { batchCopies: BATCH, settings: defaultFormatSettings, readAt: READ_AT },
        formats: [],
        settings: defaultFormatSettings,
      }),
      planBatch: [
        PlanningMachine.SideEffect.PlanBatch({
          batch: {
            batchCopies: BATCH_READ_AGAIN,
            settings: defaultFormatSettings,
            readAt: READ_AT,
          },
        }),
      ],
    })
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
      batchCopies: plannedBatchOf(landed).batchCopies,
      readUnder: plannedBatchOf(landed).settings,
      readAt: plannedBatchOf(landed).readAt,
    }).toEqual({
      chosen: Option.some(RecordChoice.DontAdd()),
      summary: SETTLED,
      batchCopies: BATCH_READ_AGAIN,
      readUnder: SETTINGS_WITH_VANCOUVER,
      readAt: READ_AT,
    })
  })

  it('should keep the keys of the choices a read again could not keep until the next choice', () => {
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
    expect([summaryOf(landed).choicesNotKept, summaryOf(chosenAfter).choicesNotKept]).toEqual([
      [keyOf(prescription)],
      [],
    ])
  })

  it('should read again under the second of two overlapping changes, the first’s answer changing nothing', () => {
    // Arrange
    const firstChange = apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination
    const overtaken = waitingOn(firstChange, 'ReadFilesAgain')
    const secondChange = apply({ state: firstChange, event: Event.ReadAgainAsked() })

    // Act
    const afterOvertaken = folded(secondChange.destination, [
      planningEvent(
        PlanningMachine.Event.FilesWereReadAgain({
          answers: overtaken,
          batch: { batchCopies: BATCH, settings: overtaken.settings, readAt: READ_AT },
        })
      ),
      planningEvent(PlanningMachine.Event.ReadingFilesFailed({ answers: overtaken })),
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
      readUnder: plannedBatchOf(landed).settings,
    }).toEqual({
      secondGave: [SideEffect.PlanningMachine({ sideEffect: overtaken })],
      equalSideEffects: overtaken,
      overtakenDropped: true,
      settingsStatus: Option.some(SettingsStatus.Applied()),
      readUnder: SETTINGS_WITH_VANCOUVER,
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
      planningEvent(PlanningMachine.Event.PlanningBatchFailed({ answers: overtaken })),
    ])

    // Assert
    expect({
      unchanged: answered.destination === askedAgain,
      sideEffects: answered.sideEffects,
    }).toEqual({ unchanged: true, sideEffects: [] })
  })

  it('should keep the plan, the settings and the last write’s failure when a read again fails, and hold the side effect that failed: the read, or the plan', () => {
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
          })
        ),
      }).destination,
      apply({
        state: planningBatchAgain,
        event: planningEvent(
          PlanningMachine.Event.PlanningBatchFailed({
            answers: waitingOn(planningBatchAgain, 'PlanBatch'),
          })
        ),
      }).destination,
    ]

    // Assert
    expect(
      failedAgain.map((state) => ({
        summary: summaryOf(state),
        sameReview: reviewAt(state) === reviewAt(before),
        settings: state.settings,
      }))
    ).toEqual(
      [
        { held: readFilesAgain, why: ReadAgainFailure.ReadingFilesFailed() },
        { held: planBatch, why: ReadAgainFailure.PlanningBatchFailed() },
      ].map(({ held, why }) => ({
        summary: {
          ...SETTLED,
          settingsStatus: Option.some(
            SettingsStatus.NotApplied({
              formats: ['lifelabs-pdf'],
              readAgainFailure: Option.some(why),
            })
          ),
          lastReadAgainFailure: Option.some(held),
          lastWriteFailure: Option.some(WriteFailure.Unanswered()),
        },
        sameReview: true,
        settings: SETTINGS_WITH_VANCOUVER,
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
      lifeLabsZoneChanged(DateTime.zoneUnsafeMakeNamed('America/Halifax')),
    ])
    const afterWriteFailed = writeFailed(changedWhileWriting, WriteFailure.Unanswered())

    // Assert — the failure is still held, and said of neither state
    const notApplied = Option.some(
      SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'], readAgainFailure: Option.none() })
    )
    expect([changedWhileWriting, afterWriteFailed].map(summaryOf)).toEqual([
      {
        ...SETTLED,
        phase: 'Writing',
        settingsStatus: notApplied,
        lastReadAgainFailure: Option.some(readFilesAgain),
        waitingOn: Option.some('WriteResources'),
      },
      {
        ...SETTLED,
        settingsStatus: notApplied,
        lastReadAgainFailure: Option.some(readFilesAgain),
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
        formats: ['lifelabs-pdf'],
        readAgainFailure: Option.some(ReadAgainFailure.ReadingFilesFailed()),
      })
    )
    expect([whileWriting, afterWriteFailed].map(summaryOf)).toEqual([
      {
        ...SETTLED,
        phase: 'Writing',
        settingsStatus: notApplied,
        lastReadAgainFailure: Option.some(readFilesAgain),
        waitingOn: Option.some('WriteResources'),
      },
      {
        ...SETTLED,
        settingsStatus: notApplied,
        lastReadAgainFailure: Option.some(readFilesAgain),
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
        SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'], readAgainFailure: Option.none() })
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
      phase: asked.destination.phase._tag,
      sameReview: reviewAt(asked.destination) === reviewAt(before),
      done: finished.destination.phase,
      doneGives: finished.sideEffects,
    }).toEqual({
      sideEffects: [
        SideEffect.WritingMachine({
          sideEffect: WritingMachine.SideEffect.WriteResources({
            resources: write._tag === 'Ready' ? write.resources : [],
          }),
        }),
      ],
      phase: 'Writing',
      sameReview: true,
      done: Phase.Done({ review: reviewAt(before) }),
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
