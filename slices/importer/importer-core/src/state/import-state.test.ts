// oxlint-disable import/max-dependencies -- folds every kind of event over plans built from the step folders' helpers
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import { planOf } from '../pipeline/7-resolve/resolve-plan.test-helpers.ts'
import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { chooseExisting } from '../pipeline/plan/choose-existing.ts'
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
import * as RecordChoice from '../pipeline/plan/record-choice.ts'
import { defaultFormatSettings } from '../registry.ts'
import * as ImportEvent from './import-event.ts'
import {
  afterEvents,
  foldOf,
  keyOf,
  lifeLabsZoneChanged,
  outcomeOf,
  pendingGenerationOf,
  PICKS,
  planUnderReviewOf,
  readAgainLandedAs,
  readLandedAs,
  reported,
  reviewing,
  SETTINGS_WITH_VANCOUVER,
} from './import-state.test-helpers.ts'
import * as ImportState from './import-state.ts'
import { type PlanUnderReview, reviewOf } from './review.ts'
import { SettingsStatus, settingsStatusOf } from './settings-status.ts'
import * as Work from './work.ts'

/**
 * Covers an import's state as folds of events. It pins what each of the
 * person's events changes in each phase, and how the reports of the work
 * the state asks for land. A report a later event overtook changes
 * nothing. The plan under review is the same object until the plan or its
 * read changes.
 */

/** Tyra's Patient from `b.pdf`, which states her gender, as the sample plan's second copy of her. */
const tyraB = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'b.pdf')

/** The plan under review `state` holds; a test that asks for one with none is wrong. */
const planUnderReviewIn = (state: ImportState.Type): PlanUnderReview =>
  Option.getOrThrowWith(planUnderReviewOf(state), () => new Error('No plan under review'))

/** What a state says of where it is, apart from the plan under review. */
interface Summary {
  readonly phase: ImportState.Phase['_tag']
  readonly settingsStatus: Option.Option<SettingsStatus>
  readonly writeFailure: Option.Option<WriteFailure.Type>
  readonly choicesNotKept: readonly RecordKey.Type[]
  readonly pendingWork: Option.Option<Work.Type['_tag']>
}

/**
 * What `state` says of where it is, apart from the plan under review, which
 * tests compare on their own. A field a phase does not hold is `None` or
 * empty.
 */
const summaryOf = (state: ImportState.Type): Summary => {
  const { phase } = state
  return {
    phase: phase._tag,
    settingsStatus:
      phase._tag === 'Reviewing' || phase._tag === 'Importing'
        ? Option.some(settingsStatusOf(state.settings, phase))
        : Option.none(),
    writeFailure: phase._tag === 'Reviewing' ? phase.writeFailure : Option.none(),
    choicesNotKept: phase._tag === 'Reviewing' ? phase.choicesNotKept : [],
    pendingWork: Option.map(ImportState.pendingWorkOf(state), ({ _tag }) => _tag),
  }
}

/** The reviewer's choice for `copy`'s record in `state`'s plan under review. */
const chosenFor = (
  state: ImportState.Type,
  copy: PlacedResource.Type
): Option.Option<RecordChoice.Type> =>
  Option.flatMap(ImportPlan.get(planUnderReviewIn(state).plan, keyOf(copy)), ({ chosen }) => chosen)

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

describe('ImportState: reading files', () => {
  it('should change nothing when no files are picked', () => {
    // Arrange
    const choosing = ImportState.initial(defaultFormatSettings)

    // Act
    const picked = ImportState.apply(choosing, ImportEvent.FilesPicked({ picks: [] }))

    // Assert
    expect(picked).toBe(choosing)
  })

  it('should read the picks under the settings as set, and review the plan once the read lands', () => {
    // Arrange
    const picked = foldOf([lifeLabsZoneChanged(), ImportEvent.FilesPicked({ picks: PICKS })])
    const plan = planOf([tyraA, tyraB], sampleServer())

    // Act
    const landed = reported(picked, readLandedAs(plan))

    // Assert
    expect({
      reading: ImportState.pendingWorkOf(picked),
      landed: summaryOf(landed),
      plan: planUnderReviewIn(landed).plan,
      readUnder: planUnderReviewIn(landed).settings,
    }).toEqual({
      reading: Option.some(
        Work.ReadPicks({ generation: 2, picks: PICKS, settings: SETTINGS_WITH_VANCOUVER })
      ),
      landed: {
        phase: 'Reviewing',
        settingsStatus: Option.some(SettingsStatus.Applied()),
        writeFailure: Option.none(),
        choicesNotKept: [],
        pendingWork: Option.none(),
      },
      plan,
      readUnder: SETTINGS_WITH_VANCOUVER,
    })
  })

  it('should say the read failed when it fails', () => {
    // Arrange
    const picked = foldOf([ImportEvent.FilesPicked({ picks: PICKS })])

    // Act
    const failed = reported(picked, (generation) => ImportEvent.ReadFailed({ generation }))

    // Assert
    expect(summaryOf(failed)).toEqual({
      phase: 'ReadFailed',
      settingsStatus: Option.none(),
      writeFailure: Option.none(),
      choicesNotKept: [],
      pendingWork: Option.none(),
    })
  })

  it('should review the plan as read under the settings the read started with, when the settings change while the picks are read', () => {
    // Arrange
    const changedWhileReading = foldOf([
      ImportEvent.FilesPicked({ picks: PICKS }),
      lifeLabsZoneChanged(),
    ])

    // Act
    const landed = reported(changedWhileReading, readLandedAs(planOf([tyraA, tyraB])))

    // Assert
    expect({
      settingsStatus: summaryOf(landed).settingsStatus,
      readUnder: planUnderReviewIn(landed).settings,
    }).toEqual({
      settingsStatus: Option.some(SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'] })),
      readUnder: defaultFormatSettings,
    })
  })

  it('should drop the reports of a read that starting over overtook', () => {
    // Arrange
    const first = foldOf([ImportEvent.FilesPicked({ picks: PICKS })])
    const overtaken = pendingGenerationOf(first)
    const second = afterEvents(first, [
      ImportEvent.StartedOver(),
      ImportEvent.FilesPicked({ picks: PICKS }),
    ])

    // Act
    const afterStaleReports = afterEvents(second, [
      readLandedAs(planOf([tyraA]))(overtaken),
      ImportEvent.ReadFailed({ generation: overtaken }),
    ])

    // Assert
    expect({
      unchanged: afterStaleReports === second,
      generation: pendingGenerationOf(second) > overtaken,
    }).toEqual({ unchanged: true, generation: true })
  })
})

describe('ImportState: the reviewer’s choices', () => {
  it('should take a choice and a reset while reviewing', () => {
    // Arrange
    const before = reviewing()

    // Act
    const chosen = ImportState.apply(
      before,
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() })
    )
    const reset = ImportState.apply(
      chosen,
      ImportEvent.ChoicesReset({ keys: [keyOf(prescription)] })
    )

    // Assert
    expect([chosenFor(chosen, prescription), chosenFor(reset, prescription)]).toEqual([
      Option.some(RecordChoice.DontAdd()),
      Option.none(),
    ])
  })

  it('should take no choice, reset or existing record picked while importing', () => {
    // Arrange
    const importing = ImportState.apply(reviewing(), ImportEvent.ImportAsked())

    // Act
    const after = afterEvents(importing, [
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() }),
      ImportEvent.ChoicesReset({ keys: [keyOf(tyraA)] }),
      ImportEvent.ExistingRecordPicked({ key: keyOf(tyraA), existing: storedTyra }),
    ])

    // Assert
    expect({ phase: importing.phase._tag, unchanged: after === importing }).toEqual({
      phase: 'Importing',
      unchanged: true,
    })
  })

  it('should merge a record into the existing record picked for it by the plan’s rule for a picked record', () => {
    // Arrange
    const before = reviewing()
    const { plan } = planUnderReviewIn(before)
    const picked = storedTyraUnder('p-9')

    // Act
    const merged = ImportState.apply(
      before,
      ImportEvent.ExistingRecordPicked({ key: keyOf(tyraA), existing: picked })
    )

    // Assert
    expect(planUnderReviewIn(merged).plan).toEqual(
      Option.getOrThrow(chooseExisting(plan, keyOf(tyraA), picked))
    )
  })
})

describe('ImportState: settings', () => {
  it('should keep a settings change while choosing files, reading nothing again', () => {
    // Arrange / Act
    const changed = foldOf([lifeLabsZoneChanged()])

    // Assert
    expect({
      settings: changed.settings,
      pendingWork: ImportState.pendingWorkOf(changed),
    }).toEqual({ settings: SETTINGS_WITH_VANCOUVER, pendingWork: Option.none() })
  })

  it('should read the changed format again while reviewing, the plan under review staying', () => {
    // Arrange
    const before = reviewing()

    // Act
    const changed = ImportState.apply(before, lifeLabsZoneChanged())

    // Assert
    expect({
      summary: summaryOf(changed),
      work: Option.map(ImportState.pendingWorkOf(changed), (work) =>
        Work.match(work, {
          ReadPicks: () => 'ReadPicks',
          ReadFormatsAgain: ({ formats, settings }) => ({ formats, settings }),
          SendWrite: () => 'SendWrite',
        })
      ),
      samePlanUnderReview: planUnderReviewIn(changed) === planUnderReviewIn(before),
    }).toEqual({
      summary: {
        phase: 'Reviewing',
        settingsStatus: Option.some(SettingsStatus.Rereading()),
        writeFailure: Option.none(),
        choicesNotKept: [],
        pendingWork: Option.some('ReadFormatsAgain'),
      },
      work: Option.some({ formats: ['lifelabs-pdf'], settings: SETTINGS_WITH_VANCOUVER }),
      samePlanUnderReview: true,
    })
  })

  it('should keep a choice made while the files are read again on the plan read again', () => {
    // Arrange
    const rereading = afterEvents(reviewing(), [
      lifeLabsZoneChanged(),
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() }),
    ])

    // Act
    const landed = reported(rereading, readAgainLandedAs(planOf([tyraA, prescription, tyraB])))

    // Assert
    expect({
      chosen: chosenFor(landed, prescription),
      settingsStatus: summaryOf(landed).settingsStatus,
      readUnder: planUnderReviewIn(landed).settings,
      readAt: planUnderReviewIn(landed).readAt,
    }).toEqual({
      chosen: Option.some(RecordChoice.DontAdd()),
      settingsStatus: Option.some(SettingsStatus.Applied()),
      readUnder: SETTINGS_WITH_VANCOUVER,
      readAt: planUnderReviewIn(rereading).readAt,
    })
  })

  it('should keep the keys of the choices a read again could not keep until the next choice', () => {
    // Arrange
    const rereading = afterEvents(reviewing(), [
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() }),
      lifeLabsZoneChanged(),
    ])
    const landed = reported(rereading, readAgainLandedAs(planOf([tyraA, tyraB], sampleServer())))

    // Act
    const chosenAfter = ImportState.apply(
      landed,
      ImportEvent.ChoiceMade({ keys: [keyOf(tyraA)], choice: RecordChoice.SaveAsNewRecord() })
    )

    // Assert
    expect([summaryOf(landed).choicesNotKept, summaryOf(chosenAfter).choicesNotKept]).toEqual([
      [keyOf(prescription)],
      [],
    ])
  })

  it('should clear the choices not kept as soon as a read again is asked, before it lands', () => {
    // Arrange
    const rereading = afterEvents(reviewing(), [
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() }),
      lifeLabsZoneChanged(),
    ])
    const landed = reported(rereading, readAgainLandedAs(planOf([tyraA, tyraB], sampleServer())))

    // Act
    const askedAgain = ImportState.apply(landed, ImportEvent.ReadAgainAsked())

    // Assert
    expect({
      before: summaryOf(landed).choicesNotKept,
      after: summaryOf(askedAgain),
    }).toEqual({
      before: [keyOf(prescription)],
      after: {
        phase: 'Reviewing',
        settingsStatus: Option.some(SettingsStatus.Rereading()),
        writeFailure: Option.none(),
        choicesNotKept: [],
        pendingWork: Option.some('ReadFormatsAgain'),
      },
    })
  })

  it('should read again under the second of two overlapping changes, dropping the first read again', () => {
    // Arrange
    const firstChange = ImportState.apply(reviewing(), lifeLabsZoneChanged())
    const overtaken = pendingGenerationOf(firstChange)
    const secondChange = ImportState.apply(firstChange, ImportEvent.ReadAgainAsked())

    // Act
    const afterStale = ImportState.apply(
      secondChange,
      readAgainLandedAs(planOf([tyraA]))(overtaken)
    )
    const landed = reported(afterStale, readAgainLandedAs(planOf([tyraA, tyraB])))

    // Assert
    expect({
      staleDropped: afterStale === secondChange,
      settingsStatus: summaryOf(landed).settingsStatus,
      readUnder: planUnderReviewIn(landed).settings,
    }).toEqual({
      staleDropped: true,
      settingsStatus: Option.some(SettingsStatus.Applied()),
      readUnder: SETTINGS_WITH_VANCOUVER,
    })
  })

  it('should leave the settings not applied and the plan as it was when a read again fails', () => {
    // Arrange
    const before = reviewing()
    const changed = ImportState.apply(before, lifeLabsZoneChanged())

    // Act
    const failed = reported(changed, (generation) => ImportEvent.ReadAgainFailed({ generation }))

    // Assert
    expect({
      summary: summaryOf(failed),
      samePlanUnderReview: planUnderReviewIn(failed) === planUnderReviewIn(before),
      settings: failed.settings,
    }).toEqual({
      summary: {
        phase: 'Reviewing',
        settingsStatus: Option.some(SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'] })),
        writeFailure: Option.none(),
        choicesNotKept: [],
        pendingWork: Option.none(),
      },
      samePlanUnderReview: true,
      settings: SETTINGS_WITH_VANCOUVER,
    })
  })
})

describe('ImportState: importing', () => {
  it('should not import while the files are read again, nor a write that is blocked or writes nothing', () => {
    // Arrange
    const rereading = ImportState.apply(reviewing(), lifeLabsZoneChanged())
    const blocked = reviewing(undecidedTyraPlan())
    const nothingToWrite = ImportState.apply(
      reviewing(planOf([tyraA, tyraB])),
      ImportEvent.ChoiceMade({ keys: [keyOf(tyraA)], choice: RecordChoice.DontAdd() })
    )

    // Act
    const asked = [rereading, blocked, nothingToWrite].map((state) =>
      ImportState.apply(state, ImportEvent.ImportAsked())
    )

    // Assert
    expect(asked).toEqual([rereading, blocked, nothingToWrite])
    expect(
      asked.map((state, index) => state === [rereading, blocked, nothingToWrite][index])
    ).toEqual([true, true, true])
  })

  it('should send the write under review and end imported when every entry is accepted', () => {
    // Arrange
    const before = reviewing()
    const importing = ImportState.apply(before, ImportEvent.ImportAsked())

    // Act
    const answered = reported(importing, (generation) =>
      ImportEvent.WriteAnswered({ generation, outcomes: [outcomeOf('200 OK', true)] })
    )

    // Assert
    const { write } = reviewOf(planUnderReviewIn(before))
    expect({
      work: Option.map(ImportState.pendingWorkOf(importing), (work) =>
        Work.is('SendWrite')(work) ? work.resources : work._tag
      ),
      phase: answered.phase,
    }).toEqual({
      work: Option.some(write._tag === 'Ready' ? write.resources : []),
      phase: ImportState.Phase.Imported({ planUnderReview: planUnderReviewIn(before) }),
    })
  })

  it('should go back to reviewing with the write’s failure, kept through a later choice and a read again', () => {
    // Arrange
    const importing = ImportState.apply(reviewing(), ImportEvent.ImportAsked())
    const refusedOutcome = outcomeOf('400 Bad Request', false)

    // Act
    const refused = reported(importing, (generation) =>
      ImportEvent.WriteAnswered({ generation, outcomes: [refusedOutcome] })
    )
    const unanswered = reported(importing, (generation) =>
      ImportEvent.WriteUnanswered({ generation })
    )
    const afterChoiceAndReadAgain = afterEvents(refused, [
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() }),
      lifeLabsZoneChanged(),
    ])

    // Assert
    expect(
      [refused, unanswered, afterChoiceAndReadAgain].map((state) => summaryOf(state).writeFailure)
    ).toEqual([
      Option.some({ _tag: 'Refused', outcomes: [refusedOutcome] }),
      Option.some(WriteFailure.Unanswered()),
      Option.some({ _tag: 'Refused', outcomes: [refusedOutcome] }),
    ])
  })

  it('should keep the last write’s failure when a read again after it fails', () => {
    // Arrange
    const importing = ImportState.apply(reviewing(), ImportEvent.ImportAsked())
    const unanswered = reported(importing, (generation) =>
      ImportEvent.WriteUnanswered({ generation })
    )
    const rereading = ImportState.apply(unanswered, lifeLabsZoneChanged())

    // Act
    const failed = reported(rereading, (generation) => ImportEvent.ReadAgainFailed({ generation }))

    // Assert
    expect(summaryOf(failed)).toEqual({
      phase: 'Reviewing',
      settingsStatus: Option.some(SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'] })),
      writeFailure: Option.some(WriteFailure.Unanswered()),
      choicesNotKept: [],
      pendingWork: Option.none(),
    })
  })

  it('should drop a write’s answer once the import has started over', () => {
    // Arrange
    const importing = ImportState.apply(reviewing(), ImportEvent.ImportAsked())
    const sent = pendingGenerationOf(importing)
    const startedOver = ImportState.apply(importing, ImportEvent.StartedOver())

    // Act
    const afterAnswer = ImportState.apply(
      startedOver,
      ImportEvent.WriteAnswered({ generation: sent, outcomes: [outcomeOf('200 OK', true)] })
    )

    // Assert
    expect(afterAnswer).toBe(startedOver)
  })
})

describe('ImportState: starting over', () => {
  it('should drop everything but the settings, which the next read runs under', () => {
    // Arrange
    const reviewed = afterEvents(reviewing(), [lifeLabsZoneChanged()])

    // Act
    const startedOver = ImportState.apply(reviewed, ImportEvent.StartedOver())
    const pickedAgain = ImportState.apply(startedOver, ImportEvent.FilesPicked({ picks: PICKS }))

    // Assert
    expect({
      summary: summaryOf(startedOver),
      settings: startedOver.settings,
      readUnder: Option.map(ImportState.pendingWorkOf(pickedAgain), (work) =>
        Work.is('ReadPicks')(work) ? work.settings : work._tag
      ),
    }).toEqual({
      summary: {
        phase: 'ChoosingFiles',
        settingsStatus: Option.none(),
        writeFailure: Option.none(),
        choicesNotKept: [],
        pendingWork: Option.none(),
      },
      settings: SETTINGS_WITH_VANCOUVER,
      readUnder: Option.some(SETTINGS_WITH_VANCOUVER),
    })
  })
})

describe('ImportState: the plan under review', () => {
  it('should hold the plan a choice makes in a new plan under review, read as before', () => {
    // Arrange
    const before = reviewing()
    const choice = ImportEvent.ChoiceMade({
      keys: [keyOf(prescription)],
      choice: RecordChoice.DontAdd(),
    })

    // Act
    const chosen = ImportState.apply(before, choice)

    // Assert
    const { plan, ...read } = planUnderReviewIn(before)
    expect(planUnderReviewIn(chosen)).toEqual({
      ...read,
      plan: ImportPlan.choose(plan, [keyOf(prescription)], RecordChoice.DontAdd()),
    })
    expect(planUnderReviewIn(chosen)).not.toBe(planUnderReviewIn(before))
  })

  it('should give the same plan under review across events that change neither the plan nor its read', () => {
    // Arrange
    const before = reviewing()
    const importing = ImportState.apply(before, ImportEvent.ImportAsked())

    // Act
    const unanswered = reported(importing, (generation) =>
      ImportEvent.WriteUnanswered({ generation })
    )
    const askedAgain = ImportState.apply(unanswered, ImportEvent.ReadAgainAsked())
    const failedAgain = reported(askedAgain, (generation) =>
      ImportEvent.ReadAgainFailed({ generation })
    )
    const changed = ImportState.apply(failedAgain, lifeLabsZoneChanged())

    // Assert
    expect(
      [importing, unanswered, askedAgain, failedAgain, changed].map(
        (state) => planUnderReviewIn(state) === planUnderReviewIn(before)
      )
    ).toEqual([true, true, true, true, true])
  })
})
