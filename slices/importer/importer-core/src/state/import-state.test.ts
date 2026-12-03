// oxlint-disable import/max-dependencies -- folds every kind of event over plans built from the pipeline folders' helpers
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { chooseExisting } from '../phases/choose-existing.ts'
import * as PlanningMachine from '../phases/planning-machine.ts'
import * as ReviewMachine from '../phases/review-machine.ts'
import { reviewOf } from '../phases/review.ts'
import * as WritingMachine from '../phases/writing-machine.ts'
import type * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import { planOf } from '../pipeline/7-resolve/resolve-plan.test-helpers.ts'
import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import {
  candidate,
  copyOf,
  detached,
  prescription,
  sampleServer,
  serverHolding,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
} from '../pipeline/plan/import-plan.test-helpers.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import {
  BATCH,
  BATCH_READ_AGAIN,
  outcomeOf,
  READ_AT,
  SETTINGS_WITH_VANCOUVER,
} from '../pipeline/plan/planned-batch.test-helpers.ts'
import type { PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import * as RecordChoice from '../pipeline/plan/record-choice.ts'
import { defaultFormatSettings } from '../registry.ts'
import { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'
import {
  afterEvents,
  folded,
  foldOf,
  keyOf,
  lifeLabsZoneChanged,
  batchWasPlanned,
  PICKS,
  plannedBatchIn,
  planningWaitingOn,
  filesWereReadAgain,
  readAgainPlannedAs,
  readAndPlannedAs,
  filesWereRead,
  reviewing,
  settingsStatusIn,
  waitingOnTagOf,
  writingWaitingOn,
} from './import-state.test-helpers.ts'
import { apply, initial, Phase, type State } from './import-state.ts'
import { SettingsStatus } from './settings-status.ts'

/**
 * Covers an import's state as folds of events, with no server. It pins
 * every movement between phases and the side effects each gives, what each
 * of the person's events changes at each phase, and how the answers to the
 * side effects are taken. An answer to a side effect no longer waited on, or an
 * event for a phase the import is not at, changes nothing. The planned
 * batch is the same object until the plan or its read changes.
 */

/** Tyra's Patient from `b.pdf`, which states her gender, as the sample plan's second copy of her. */
const tyraB = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'b.pdf')

/** The side effect of `tag` the Planning machine waits on in `state`; a test that asks for another is wrong. */
const waitingOn = <Tag extends PlanningMachine.SideEffect['_tag']>(
  state: State,
  tag: Tag
): Extract<PlanningMachine.SideEffect, { readonly _tag: Tag }> => {
  const sideEffect = Option.getOrThrowWith(
    planningWaitingOn(state),
    () => new Error('The Planning machine waits on nothing')
  )
  if (sideEffect._tag !== tag) throw new Error(`Waits on ${sideEffect._tag}, not ${tag}`)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- its tag is `tag`
  return sideEffect as Extract<PlanningMachine.SideEffect, { readonly _tag: Tag }>
}

/** The write `state` waits on; a test that asks for one with none is wrong. */
const writeOf = (state: State): WritingMachine.WriteResources =>
  Option.getOrThrowWith(writingWaitingOn(state), () => new Error('Waits on no write'))

/** The Planning machine's `event`, as the import's. */
const planning = (event: PlanningMachine.Event): Event => Event.PlanningMachine({ event })

/** The reviewer's `event`, as the import's. */
const review = (event: ReviewMachine.Event): Event => Event.ReviewMachine({ event })

/** The Writing machine's `event`, as the import's. */
const writingEvent = (event: WritingMachine.Event): Event => Event.WritingMachine({ event })

/** A choice not to add the prescription. */
const DONT_ADD_PRESCRIPTION = review(
  ReviewMachine.Event.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() })
)

/** Import asked. */
const IMPORT_ASKED = review(ReviewMachine.Event.ImportAsked())

/** The planned batch `state` holds; a test that asks for one with none is wrong. */
const plannedBatchOf = (state: State): PlannedBatch =>
  Option.getOrThrowWith(plannedBatchIn(state), () => new Error('No planned batch'))

/** What a state says of where it is, apart from the planned batch. */
interface Summary {
  readonly phase: Phase['_tag']
  readonly settingsStatus: Option.Option<SettingsStatus>
  readonly lastWriteFailure: Option.Option<WriteFailure.Type>
  readonly choicesNotKept: readonly RecordKey.Type[]
  readonly waitingOn: Option.Option<string>
}

/**
 * What `state` says of where it is, apart from the planned batch, which
 * tests compare on their own. A field a phase does not hold is `None` or
 * empty.
 */
const summaryOf = (state: State): Summary => {
  const { phase } = state
  return {
    phase: phase._tag,
    settingsStatus: settingsStatusIn(state),
    lastWriteFailure: phase._tag === 'Reviewing' ? phase.lastWriteFailure : Option.none(),
    choicesNotKept: phase._tag === 'Reviewing' ? phase.review.choicesNotKept : [],
    waitingOn: waitingOnTagOf(state),
  }
}

/** A summary of a state reviewing, with nothing else to say. */
const SETTLED: Summary = {
  phase: 'Reviewing',
  settingsStatus: Option.some(SettingsStatus.Applied()),
  lastWriteFailure: Option.none(),
  choicesNotKept: [],
  waitingOn: Option.none(),
}

/** The reviewer's choice for `copy`'s record in `state`'s planned batch. */
const chosenFor = (state: State, copy: PlacedResource.Type): Option.Option<RecordChoice.Type> =>
  Option.flatMap(ImportPlan.get(plannedBatchOf(state).plan, keyOf(copy)), ({ chosen }) => chosen)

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

/** `state` writing, after Import was asked of it. */
const writing = (state: State): State => apply(state, IMPORT_ASKED).state

/** `state` after the write it waits on failed with `failure`. */
const writeFailed = (state: State, failure: WriteFailure.Type): State =>
  apply(
    state,
    writingEvent(WritingMachine.Event.WritingResourcesFailed({ answers: writeOf(state), failure }))
  ).state

/** An import whose planning failed. */
const failed = (): State => {
  const picked = foldOf([Event.FilesPicked({ picks: PICKS })])
  return apply(
    picked,
    planning(PlanningMachine.Event.ReadingFilesFailed({ answers: waitingOn(picked, 'ReadFiles') }))
  ).state
}

describe('ImportMachine: planning', () => {
  it('should change nothing and give no side effect when no files are picked', () => {
    // Arrange
    const choosing = initial(defaultFormatSettings)

    // Act
    const picked = apply(choosing, Event.FilesPicked({ picks: [] }))

    // Assert
    expect({ same: picked.state === choosing, sideEffects: picked.sideEffects }).toEqual({
      same: true,
      sideEffects: [],
    })
  })

  it('should read the picks under the settings as set, plan the batch read, and review the batch once it is planned', () => {
    // Arrange
    const plan = planOf([tyraA, tyraB], sampleServer())
    const changed = foldOf([lifeLabsZoneChanged()])

    // Act
    const picked = apply(changed, Event.FilesPicked({ picks: PICKS }))
    const readFiles = waitingOn(picked.state, 'ReadFiles')
    const read = apply(
      picked.state,
      planning(
        PlanningMachine.Event.FilesWereRead({
          answers: readFiles,
          batch: { batchCopies: BATCH, settings: readFiles.settings, readAt: READ_AT },
        })
      )
    )
    const planned = apply(
      read.state,
      planning(
        PlanningMachine.Event.BatchWasPlanned({ answers: waitingOn(read.state, 'PlanBatch'), plan })
      )
    )

    // Assert
    expect({
      readGiven: picked.sideEffects,
      readPhase: picked.state.phase._tag,
      matchGiven: read.sideEffects,
      matchPhase: read.state.phase._tag,
      planned: summaryOf(planned.state),
      plannedGives: planned.sideEffects,
      plannedBatch: plannedBatchOf(planned.state),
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
    const readingFilesFailed = apply(
      picked,
      planning(
        PlanningMachine.Event.ReadingFilesFailed({ answers: waitingOn(picked, 'ReadFiles') })
      )
    )
    const planningBatchFailed = apply(
      planningBatch,
      planning(
        PlanningMachine.Event.PlanningBatchFailed({
          answers: waitingOn(planningBatch, 'PlanBatch'),
        })
      )
    )

    // Assert
    expect(
      [readingFilesFailed, planningBatchFailed].map(({ state, sideEffects }) => ({
        phase: state.phase,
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
        settingsStatus: Option.some(SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'] })),
        readUnder: defaultFormatSettings,
      }))
    )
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
      planning(
        PlanningMachine.Event.FilesWereRead({
          answers: overtaken,
          batch: { batchCopies: BATCH, settings: overtaken.settings, readAt: READ_AT },
        })
      ),
      planning(PlanningMachine.Event.ReadingFilesFailed({ answers: overtaken })),
    ])

    // Assert
    expect({
      equalSideEffects: waitingOn(second, 'ReadFiles'),
      unchanged: answered.state === second,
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
      planning(
        PlanningMachine.Event.BatchWasPlanned({ answers: overtaken, plan: planOf([tyraA]) })
      ),
      planning(PlanningMachine.Event.PlanningBatchFailed({ answers: overtaken })),
    ])

    // Assert
    expect({
      equalSideEffects: waitingOn(second, 'PlanBatch'),
      unchanged: answered.state === second,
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
      planning(
        PlanningMachine.Event.FilesWereRead({
          answers: read,
          batch: { batchCopies: BATCH, settings: read.settings, readAt: READ_AT },
        })
      ),
      planning(
        PlanningMachine.Event.BatchWasPlanned({ answers: planBatch, plan: planOf([tyraA]) })
      ),
      planning(PlanningMachine.Event.PlanningBatchFailed({ answers: planBatch })),
    ])

    // Assert
    expect({ unchanged: answered.state === reviewed, sideEffects: answered.sideEffects }).toEqual({
      unchanged: true,
      sideEffects: [],
    })
  })

  it('should change nothing at Picking: a write’s answer once the import has started over', () => {
    // Arrange
    const importing = writing(reviewing())
    const write = writeOf(importing)
    const startedOver = apply(importing, Event.StartedOver()).state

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
      unchanged: answered.state === startedOver,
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
      unchanged: answered.state === secondWrite,
      sideEffects: answered.sideEffects,
    }).toEqual({ equalSideEffects: overtaken, unchanged: true, sideEffects: [] })
  })
})

describe('ImportMachine: an event for a phase the import is not at', () => {
  it('should give back the same state for the reviewer’s and the write’s events while planning, failed or done', () => {
    // Arrange
    const write = WritingMachine.start([storedTyra]).state.waitingOn
    const events = [
      DONT_ADD_PRESCRIPTION,
      IMPORT_ASKED,
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: write })),
    ]
    const importing = writing(reviewing())
    const finished = apply(
      importing,
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(importing) }))
    ).state
    const states = [foldOf([Event.FilesPicked({ picks: PICKS })]), failed(), finished]

    // Act
    const answered = states.map((state) => ({ state, after: folded(state, events) }))

    // Assert
    expect({
      phases: states.map(({ phase }) => phase._tag),
      unchanged: answered.map(
        ({ state, after }) => after.state === state && after.sideEffects.length === 0
      ),
    }).toEqual({
      phases: ['Planning', 'Failed', 'Done'],
      unchanged: [true, true, true],
    })
  })

  it('should give back the same state for a write’s answer while reviewing, and for a settings change or a read again asked while writing', () => {
    // Arrange
    const reviewed = reviewing()
    const importing = writing(reviewing())
    const write = writeOf(importing)

    // Act
    const atReview = folded(reviewed, [
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: write })),
    ])
    const atWrite = folded(importing, [Event.ReadAgainAsked()])
    const changedAtWrite = apply(importing, lifeLabsZoneChanged())

    // Assert
    expect({
      atReview: atReview.state === reviewed && atReview.sideEffects.length === 0,
      atWrite: atWrite.state === importing && atWrite.sideEffects.length === 0,
      changedAtWrite: {
        phase: changedAtWrite.state.phase === importing.phase,
        settings: changedAtWrite.state.settings,
        sideEffects: changedAtWrite.sideEffects,
      },
    }).toEqual({
      atReview: true,
      atWrite: true,
      changedAtWrite: { phase: true, settings: SETTINGS_WITH_VANCOUVER, sideEffects: [] },
    })
  })
})

describe('ImportMachine: the reviewer’s choices', () => {
  it('should take a choice and a reset while reviewing, with no side effect', () => {
    // Arrange
    const before = reviewing()

    // Act
    const chosen = apply(before, DONT_ADD_PRESCRIPTION)
    const reset = apply(
      chosen.state,
      review(ReviewMachine.Event.ChoicesReset({ keys: [keyOf(prescription)] }))
    )

    // Assert
    expect({
      chosen: [chosenFor(chosen.state, prescription), chosenFor(reset.state, prescription)],
      sideEffects: [...chosen.sideEffects, ...reset.sideEffects],
    }).toEqual({ chosen: [Option.some(RecordChoice.DontAdd()), Option.none()], sideEffects: [] })
  })

  it('should take no choice, reset or existing record picked while writing', () => {
    // Arrange
    const importing = writing(reviewing())

    // Act
    const after = folded(importing, [
      DONT_ADD_PRESCRIPTION,
      review(ReviewMachine.Event.ChoicesReset({ keys: [keyOf(tyraA)] })),
      review(ReviewMachine.Event.ExistingRecordPicked({ key: keyOf(tyraA), existing: storedTyra })),
    ])

    // Assert
    expect({ phase: importing.phase._tag, unchanged: after.state === importing }).toEqual({
      phase: 'Writing',
      unchanged: true,
    })
  })

  it('should merge a record into the existing record picked for it by the rule for a picked record', () => {
    // Arrange
    const before = reviewing()
    const { plan } = plannedBatchOf(before)
    const picked = storedTyraUnder('p-9')

    // Act
    const merged = apply(
      before,
      review(ReviewMachine.Event.ExistingRecordPicked({ key: keyOf(tyraA), existing: picked }))
    ).state

    // Assert
    expect(plannedBatchOf(merged).plan).toEqual(
      Option.getOrThrow(chooseExisting(plan, keyOf(tyraA), picked))
    )
  })

  it('should give back the same state for an existing record picked for a record the plan holds no entry for', () => {
    // Arrange
    const before = reviewing(planOf([tyraA]))

    // Act
    const picked = apply(
      before,
      review(
        ReviewMachine.Event.ExistingRecordPicked({ key: keyOf(prescription), existing: storedTyra })
      )
    )

    // Assert
    expect(picked.state).toBe(before)
  })
})

describe('ImportMachine: settings', () => {
  it('should keep a settings change while choosing files, reading nothing again', () => {
    // Arrange / Act
    const changed = apply(initial(defaultFormatSettings), lifeLabsZoneChanged())

    // Assert
    expect({
      settings: changed.state.settings,
      phase: changed.state.phase,
      sideEffects: changed.sideEffects,
    }).toEqual({
      settings: SETTINGS_WITH_VANCOUVER,
      phase: Phase.Picking(),
      sideEffects: [],
    })
  })

  it('should read the changed format again while reviewing, the planned batch staying', () => {
    // Arrange
    const before = reviewing()

    // Act
    const changed = apply(before, lifeLabsZoneChanged())

    // Assert
    expect({
      summary: summaryOf(changed.state),
      sideEffects: changed.sideEffects,
      samePlannedBatch: plannedBatchOf(changed.state) === plannedBatchOf(before),
    }).toEqual({
      summary: {
        ...SETTLED,
        settingsStatus: Option.some(SettingsStatus.ReadingAgain()),
        waitingOn: Option.some('ReadFilesAgain'),
      },
      sideEffects: [
        SideEffect.PlanningMachine({
          sideEffect: PlanningMachine.SideEffect.ReadFilesAgain({
            batch: { batchCopies: BATCH, settings: defaultFormatSettings, readAt: READ_AT },
            formats: ['lifelabs-pdf'],
            settings: SETTINGS_WITH_VANCOUVER,
          }),
        }),
      ],
      samePlannedBatch: true,
    })
  })

  it('should read every format again when a read again is asked, under the settings as set', () => {
    // Arrange
    const before = reviewing()

    // Act
    const asked = apply(before, Event.ReadAgainAsked())

    // Assert
    expect({ summary: summaryOf(asked.state), sideEffects: asked.sideEffects }).toEqual({
      summary: {
        ...SETTLED,
        settingsStatus: Option.some(SettingsStatus.ReadingAgain()),
        waitingOn: Option.some('ReadFilesAgain'),
      },
      sideEffects: [
        SideEffect.PlanningMachine({
          sideEffect: PlanningMachine.SideEffect.ReadFilesAgain({
            batch: { batchCopies: BATCH, settings: defaultFormatSettings, readAt: READ_AT },
            formats: [],
            settings: defaultFormatSettings,
          }),
        }),
      ],
    })
  })

  it('should plan the batch read again under its settings at the instant the files were first read', () => {
    // Arrange
    const readingAgain = apply(reviewing(), lifeLabsZoneChanged()).state
    const readFilesAgain = waitingOn(readingAgain, 'ReadFilesAgain')

    // Act
    const read = apply(
      readingAgain,
      planning(
        PlanningMachine.Event.FilesWereReadAgain({
          answers: readFilesAgain,
          batch: {
            batchCopies: BATCH_READ_AGAIN,
            settings: readFilesAgain.settings,
            readAt: readFilesAgain.batch.readAt,
          },
        })
      )
    )

    // Assert
    const planBatch = PlanningMachine.SideEffect.PlanBatch({
      batch: { batchCopies: BATCH_READ_AGAIN, settings: SETTINGS_WITH_VANCOUVER, readAt: READ_AT },
    })
    expect({
      sideEffects: read.sideEffects,
      settingsStatus: summaryOf(read.state).settingsStatus,
      waitsOnWhatItGave:
        Option.getOrNull(planningWaitingOn(read.state)) ===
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
        settings: defaultFormatSettings['lifelabs-pdf'],
      }),
    ])

    const readFilesAgain = waitingOn(readingAgain, 'ReadFilesAgain')

    // Act
    const read = apply(
      readingAgain,
      planning(
        PlanningMachine.Event.FilesWereReadAgain({
          answers: readFilesAgain,
          batch: {
            batchCopies: BATCH_READ_AGAIN,
            settings: readFilesAgain.settings,
            readAt: readFilesAgain.batch.readAt,
          },
        })
      )
    )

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
    const chosenAfter = apply(
      landed,
      review(
        ReviewMachine.Event.ChoiceMade({
          keys: [keyOf(tyraA)],
          choice: RecordChoice.SaveAsNewRecord(),
        })
      )
    ).state

    // Assert
    expect([summaryOf(landed).choicesNotKept, summaryOf(chosenAfter).choicesNotKept]).toEqual([
      [keyOf(prescription)],
      [],
    ])
  })

  it('should clear the choices not kept as soon as a read again is asked, before it finishes', () => {
    // Arrange
    const readingAgain = afterEvents(reviewing(), [DONT_ADD_PRESCRIPTION, lifeLabsZoneChanged()])
    const landed = readAgainPlannedAs(readingAgain, planOf([tyraA, tyraB], sampleServer()))

    // Act
    const askedAgain = apply(landed, Event.ReadAgainAsked()).state

    // Assert
    expect({
      before: summaryOf(landed).choicesNotKept,
      after: summaryOf(askedAgain),
    }).toEqual({
      before: [keyOf(prescription)],
      after: {
        ...SETTLED,
        settingsStatus: Option.some(SettingsStatus.ReadingAgain()),
        waitingOn: Option.some('ReadFilesAgain'),
      },
    })
  })

  it('should read again under the second of two overlapping changes, the first’s answer changing nothing', () => {
    // Arrange
    const firstChange = apply(reviewing(), lifeLabsZoneChanged()).state
    const overtaken = waitingOn(firstChange, 'ReadFilesAgain')
    const secondChange = apply(firstChange, Event.ReadAgainAsked())

    // Act
    const afterOvertaken = folded(secondChange.state, [
      planning(
        PlanningMachine.Event.FilesWereReadAgain({
          answers: overtaken,
          batch: { batchCopies: BATCH, settings: overtaken.settings, readAt: READ_AT },
        })
      ),
      planning(PlanningMachine.Event.ReadingFilesFailed({ answers: overtaken })),
    ])
    const landed = readAgainPlannedAs(afterOvertaken.state, planOf([tyraA, tyraB]))

    // Assert
    expect({
      secondGave: secondChange.sideEffects,
      equalSideEffects: waitingOn(secondChange.state, 'ReadFilesAgain'),
      overtakenDropped:
        afterOvertaken.state === secondChange.state && afterOvertaken.sideEffects.length === 0,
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
    const planningBatchAgain = filesWereReadAgain(apply(reviewing(), lifeLabsZoneChanged()).state)
    const overtaken = waitingOn(planningBatchAgain, 'PlanBatch')
    const askedAgain = apply(planningBatchAgain, Event.ReadAgainAsked()).state

    // Act
    const answered = folded(askedAgain, [
      planning(
        PlanningMachine.Event.BatchWasPlanned({ answers: overtaken, plan: planOf([tyraA]) })
      ),
      planning(PlanningMachine.Event.PlanningBatchFailed({ answers: overtaken })),
    ])

    // Assert
    expect({ unchanged: answered.state === askedAgain, sideEffects: answered.sideEffects }).toEqual(
      { unchanged: true, sideEffects: [] }
    )
  })

  it('should keep the plan, the settings and the last write’s failure when a read again fails, in reading the files or in planning the batch', () => {
    // Arrange
    const unanswered = writeFailed(writing(reviewing()), WriteFailure.Unanswered())
    const before = afterEvents(unanswered, [DONT_ADD_PRESCRIPTION])
    const changed = apply(before, lifeLabsZoneChanged()).state
    const planningBatchAgain = filesWereReadAgain(changed)

    // Act
    const failedAgain = [
      apply(
        changed,
        planning(
          PlanningMachine.Event.ReadingFilesFailed({
            answers: waitingOn(changed, 'ReadFilesAgain'),
          })
        )
      ).state,
      apply(
        planningBatchAgain,
        planning(
          PlanningMachine.Event.PlanningBatchFailed({
            answers: waitingOn(planningBatchAgain, 'PlanBatch'),
          })
        )
      ).state,
    ]

    // Assert
    expect(
      failedAgain.map((state) => ({
        summary: summaryOf(state),
        samePlannedBatch: plannedBatchOf(state) === plannedBatchOf(before),
        settings: state.settings,
      }))
    ).toEqual(
      Array.from({ length: 2 }, () => ({
        summary: {
          ...SETTLED,
          settingsStatus: Option.some(SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'] })),
          lastWriteFailure: Option.some(WriteFailure.Unanswered()),
        },
        samePlannedBatch: true,
        settings: SETTINGS_WITH_VANCOUVER,
      }))
    )
  })
})

describe('ImportMachine: importing', () => {
  it('should not write while the files are read again, nor a write that is blocked or writes nothing', () => {
    // Arrange
    const readingAgain = apply(reviewing(), lifeLabsZoneChanged()).state
    const blocked = reviewing(undecidedTyraPlan())
    const nothingToWrite = apply(
      reviewing(planOf([tyraA, tyraB])),
      review(
        ReviewMachine.Event.ChoiceMade({ keys: [keyOf(tyraA)], choice: RecordChoice.DontAdd() })
      )
    ).state
    const before = [readingAgain, blocked, nothingToWrite]

    // Act
    const asked = before.map((state) => apply(state, IMPORT_ASKED))

    // Assert
    expect(
      asked.map(({ state, sideEffects }, index) => ({
        same: state === before[index],
        sideEffects,
      }))
    ).toEqual(Array.from({ length: 3 }, () => ({ same: true, sideEffects: [] })))
  })

  it('should give a WriteResources with the ready write’s resources when Import is asked, and be done once every entry is accepted', () => {
    // Arrange
    const before = reviewing()
    const plannedBatch = plannedBatchOf(before)
    const { write } = reviewOf(plannedBatch)

    // Act
    const asked = apply(before, IMPORT_ASKED)
    const finished = apply(
      asked.state,
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(asked.state) }))
    )

    // Assert
    expect({
      sideEffects: asked.sideEffects,
      phase: asked.state.phase._tag,
      samePlannedBatch: plannedBatchOf(asked.state) === plannedBatch,
      done: finished.state.phase,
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
      samePlannedBatch: true,
      done: Phase.Done({ plannedBatch }),
      doneGives: [],
    })
  })

  it('should go back to reviewing with the write’s failure, kept through a later choice and a read again', () => {
    // Arrange
    const importing = writing(reviewing())
    const refused = refusal(outcomeOf('400 Bad Request', false))

    // Act
    const afterRefusal = writeFailed(importing, refused)
    const afterUnanswered = writeFailed(importing, WriteFailure.Unanswered())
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

describe('ImportMachine: starting over and picking again', () => {
  it('should drop everything but the settings, which the next read runs under', () => {
    // Arrange
    const reviewed = afterEvents(reviewing(), [lifeLabsZoneChanged()])

    // Act
    const startedOver = apply(reviewed, Event.StartedOver())
    const pickedAgain = apply(startedOver.state, Event.FilesPicked({ picks: PICKS }))

    // Assert
    expect({
      startedOver: startedOver.state,
      sideEffects: startedOver.sideEffects,
      pickedAgain: pickedAgain.sideEffects,
    }).toEqual({
      startedOver: { settings: SETTINGS_WITH_VANCOUVER, phase: Phase.Picking() },
      sideEffects: [],
      pickedAgain: [
        SideEffect.PlanningMachine({
          sideEffect: PlanningMachine.SideEffect.ReadFiles({
            picks: PICKS,
            settings: SETTINGS_WITH_VANCOUVER,
          }),
        }),
      ],
    })
  })

  it('should go back to Picking from every phase but Picking, which it leaves as it is', () => {
    // Arrange
    const choosing = initial(defaultFormatSettings)
    const importing = writing(reviewing())
    const states = [
      foldOf([Event.FilesPicked({ picks: PICKS })]),
      failed(),
      reviewing(),
      importing,
      apply(
        importing,
        writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(importing) }))
      ).state,
    ]

    // Act
    const startedOver = states.map((state) => apply(state, Event.StartedOver()))
    const atPicking = apply(choosing, Event.StartedOver())

    // Assert
    expect({
      from: states.map(({ phase }) => phase._tag),
      to: startedOver.map(({ state, sideEffects }) => ({ phase: state.phase, sideEffects })),
      atPickingUnchanged: atPicking.state === choosing,
    }).toEqual({
      from: ['Planning', 'Failed', 'Reviewing', 'Writing', 'Done'],
      to: Array.from({ length: 5 }, () => ({
        phase: Phase.Picking(),
        sideEffects: [],
      })),
      atPickingUnchanged: true,
    })
  })

  it('should plan the files picked from every phase, overtaking whatever was under way', () => {
    // Arrange
    const importing = writing(reviewing())
    const states = [
      foldOf([Event.FilesPicked({ picks: PICKS })]),
      failed(),
      apply(reviewing(), lifeLabsZoneChanged()).state,
      importing,
      apply(
        importing,
        writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(importing) }))
      ).state,
    ]

    // Act
    const picked = states.map((state) => apply(state, Event.FilesPicked({ picks: PICKS })))

    // Assert
    expect(
      picked.map(({ state, sideEffects }) => ({
        phase: state.phase._tag,
        sideEffects: sideEffects.map(({ sideEffect }) => sideEffect),
      }))
    ).toEqual(
      states.map(({ settings }) => ({
        phase: 'Planning',
        sideEffects: [PlanningMachine.SideEffect.ReadFiles({ picks: PICKS, settings })],
      }))
    )
  })
})

describe('ImportMachine: the planned batch', () => {
  it('should hold the plan a choice makes in a new planned batch, read as before', () => {
    // Arrange
    const before = reviewing()

    // Act
    const chosen = apply(before, DONT_ADD_PRESCRIPTION).state

    // Assert
    const { plan, ...read } = plannedBatchOf(before)
    expect(plannedBatchOf(chosen)).toEqual({
      ...read,
      plan: ImportPlan.choose(plan, [keyOf(prescription)], RecordChoice.DontAdd()),
    })
    expect(plannedBatchOf(chosen)).not.toBe(plannedBatchOf(before))
  })

  it('should give the same planned batch across events that change neither the plan nor its read', () => {
    // Arrange
    const before = reviewing()
    const importing = writing(before)

    // Act
    const unanswered = writeFailed(importing, WriteFailure.Unanswered())
    const askedAgain = apply(unanswered, Event.ReadAgainAsked()).state
    const failedAgain = apply(
      askedAgain,
      planning(
        PlanningMachine.Event.ReadingFilesFailed({
          answers: waitingOn(askedAgain, 'ReadFilesAgain'),
        })
      )
    ).state
    const changed = apply(failedAgain, lifeLabsZoneChanged()).state

    // Assert
    expect(
      [importing, unanswered, askedAgain, failedAgain, changed].map(
        (state) => plannedBatchOf(state) === plannedBatchOf(before)
      )
    ).toEqual([true, true, true, true, true])
  })
})
