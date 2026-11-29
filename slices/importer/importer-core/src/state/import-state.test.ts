// oxlint-disable import/max-dependencies -- folds every kind of event over plans built from the step folders' helpers
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import { planOf } from '../pipeline/7-resolve/resolve-plan.test-helpers.ts'
import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { differencesInPlan } from '../pipeline/plan/differences-in-plan.ts'
import {
  candidate,
  copyOf,
  detached,
  prescription,
  sampleServer,
  serverHolding,
  storedBrown,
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
  readAgainLandedAs,
  readLandedAs,
  reported,
  reviewing,
  SETTINGS_WITH_VANCOUVER,
} from './import-state.test-helpers.ts'
import * as ImportState from './import-state.ts'
import type { Review } from './review.ts'
import { SettingsStatus } from './settings-status.ts'
import * as Work from './work.ts'

/**
 * Covers an import's state as folds of events: what each of the person's
 * events changes in each phase, and how the reports of the work the state
 * asks for land, a report a later event overtook changing nothing.
 */

/** Tyra's Patient from `b.pdf`, which states her gender, as the sample plan's second copy of her. */
const tyraB = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'b.pdf')

/** The review `state` holds; a test that asks for one with none is wrong. */
const reviewIn = (state: ImportState.Type): Review =>
  Option.getOrThrowWith(ImportState.reviewOf(state), () => new Error('No review'))

/** What a state says of where it is, apart from the review. */
interface Summary {
  readonly phase: ImportState.Phase['_tag']
  readonly settingsStatus: Option.Option<SettingsStatus>
  readonly writeFailure: Option.Option<WriteFailure.Type>
  readonly choicesNotKept: readonly RecordKey.Type[]
  readonly pendingWork: Option.Option<Work.Type['_tag']>
}

/** Whether the plan under review was read under the settings as set, with a review. */
const settingsStatusIn = (state: ImportState.Type): Option.Option<SettingsStatus> =>
  Option.map(ImportState.settingsAsSetOf(state), ({ status }) => status)

/** The settings the next read of `state` runs under, or the work it asks for instead. */
const nextReadUnder = (state: ImportState.Type): Option.Option<unknown> =>
  Option.map(
    ImportState.pendingWorkOf(ImportState.apply(state, ImportEvent.FilesPicked({ picks: PICKS }))),
    (work) => (Work.is('ReadPicks')(work) ? work.settings : work._tag)
  )

/** What `state` says of where it is, apart from the review, which tests compare on their own. */
const summaryOf = (state: ImportState.Type): Summary => ({
  phase: ImportState.phaseOf(state)._tag,
  settingsStatus: settingsStatusIn(state),
  writeFailure: ImportState.writeFailureOf(state),
  choicesNotKept: ImportState.choicesNotKeptOf(state),
  pendingWork: Option.map(ImportState.pendingWorkOf(state), ({ _tag }) => _tag),
})

/** The reviewer's choice for `copy`'s record in `state`'s plan under review. */
const chosenFor = (
  state: ImportState.Type,
  copy: PlacedResource.Type
): Option.Option<RecordChoice.Type> =>
  Option.flatMap(ImportPlan.get(reviewIn(state).plan, keyOf(copy)), ({ chosen }) => chosen)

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
    const fresh = ImportState.initial(defaultFormatSettings)

    // Act
    const picked = ImportState.apply(fresh, ImportEvent.FilesPicked({ picks: [] }))

    // Assert
    expect(picked).toBe(fresh)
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
      plan: reviewIn(landed).plan,
      readUnder: reviewIn(landed).settings,
    }).toEqual({
      reading: Option.some(
        Work.ReadPicks({ generation: 1, picks: PICKS, settings: SETTINGS_WITH_VANCOUVER })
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
    expect({ phase: ImportState.phaseOf(importing)._tag, unchanged: after === importing }).toEqual({
      phase: 'Importing',
      unchanged: true,
    })
  })

  it('should merge a record into the existing record picked for it, taking the fields that fill a gap', () => {
    // Arrange
    const before = reviewing()
    const { plan } = reviewIn(before)
    const picked = storedTyraUnder('p-9')

    // Act
    const merged = ImportState.apply(
      before,
      ImportEvent.ExistingRecordPicked({ key: keyOf(tyraA), existing: picked })
    )

    // Assert
    expect(chosenFor(merged, tyraA)).toEqual(
      Option.map(differencesInPlan(plan, keyOf(tyraA), picked), ({ differences }) =>
        RecordChoice.mergeFillingGaps(picked, differences)
      )
    )
  })

  it('should change nothing when the record an existing record is picked for is no longer in the plan', () => {
    // Arrange
    const before = reviewing(planOf([tyraA, tyraB], sampleServer()))

    // Act
    const after = ImportState.apply(
      before,
      ImportEvent.ExistingRecordPicked({ key: keyOf(prescription), existing: storedBrown })
    )

    // Assert
    expect(after).toBe(before)
  })
})

describe('ImportState: settings', () => {
  it('should keep a settings change while choosing files, reading nothing again', () => {
    // Arrange / Act
    const changed = foldOf([lifeLabsZoneChanged()])

    // Assert
    expect({
      nextReadUnder: nextReadUnder(changed),
      pendingWork: ImportState.pendingWorkOf(changed),
    }).toEqual({ nextReadUnder: Option.some(SETTINGS_WITH_VANCOUVER), pendingWork: Option.none() })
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
      sameReview: reviewIn(changed) === reviewIn(before),
    }).toEqual({
      summary: {
        phase: 'Reviewing',
        settingsStatus: Option.some(SettingsStatus.Rereading()),
        writeFailure: Option.none(),
        choicesNotKept: [],
        pendingWork: Option.some('ReadFormatsAgain'),
      },
      work: Option.some({ formats: ['lifelabs-pdf'], settings: SETTINGS_WITH_VANCOUVER }),
      sameReview: true,
    })
  })

  it('should carry a choice made while the files are read again onto the plan read again', () => {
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
      settingsStatus: settingsStatusIn(landed),
      readUnder: reviewIn(landed).settings,
      readAt: reviewIn(landed).readAt,
    }).toEqual({
      chosen: Option.some(RecordChoice.DontAdd()),
      settingsStatus: Option.some(SettingsStatus.Applied()),
      readUnder: SETTINGS_WITH_VANCOUVER,
      readAt: reviewIn(rereading).readAt,
    })
  })

  it('should keep the keys of the choices a read again could not carry until the next choice', () => {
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
    expect([
      ImportState.choicesNotKeptOf(landed),
      ImportState.choicesNotKeptOf(chosenAfter),
    ]).toEqual([[keyOf(prescription)], []])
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
      settingsStatus: settingsStatusIn(landed),
      readUnder: reviewIn(landed).settings,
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
      sameReview: reviewIn(failed) === reviewIn(before),
      settings: Option.map(ImportState.settingsAsSetOf(failed), ({ settings }) => settings),
    }).toEqual({
      summary: {
        phase: 'Reviewing',
        settingsStatus: Option.some(SettingsStatus.NotApplied({ formats: ['lifelabs-pdf'] })),
        writeFailure: Option.none(),
        choicesNotKept: [],
        pendingWork: Option.none(),
      },
      sameReview: true,
      settings: Option.some(SETTINGS_WITH_VANCOUVER),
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
    const { write } = reviewIn(before)
    expect({
      work: Option.map(ImportState.pendingWorkOf(importing), (work) =>
        Work.is('SendWrite')(work) ? work.resources : work._tag
      ),
      phase: ImportState.phaseOf(answered),
    }).toEqual({
      work: Option.some(write._tag === 'Ready' ? write.resources : []),
      phase: ImportState.Phase.Imported({ review: reviewIn(before) }),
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
    expect([refused, unanswered, afterChoiceAndReadAgain].map(ImportState.writeFailureOf)).toEqual([
      Option.some({ _tag: 'Refused', outcomes: [refusedOutcome] }),
      Option.some(WriteFailure.Unanswered()),
      Option.some({ _tag: 'Refused', outcomes: [refusedOutcome] }),
    ])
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

    // Assert
    expect({
      summary: summaryOf(startedOver),
      review: ImportState.reviewOf(startedOver),
      readUnder: nextReadUnder(startedOver),
    }).toEqual({
      summary: {
        phase: 'ChoosingFiles',
        settingsStatus: Option.none(),
        writeFailure: Option.none(),
        choicesNotKept: [],
        pendingWork: Option.none(),
      },
      review: Option.none(),
      readUnder: Option.some(SETTINGS_WITH_VANCOUVER),
    })
  })
})

describe('ImportState queries', () => {
  it('should answer the same review for the same state, and a new one after a choice', () => {
    // Arrange
    const before = reviewing()

    // Act
    const chosen = ImportState.apply(
      before,
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() })
    )

    // Assert
    expect({
      sameTwice: ImportState.reviewOf(before) === ImportState.reviewOf(before),
      samePhaseTwice: ImportState.phaseOf(before) === ImportState.phaseOf(before),
      newAfterChoice: reviewIn(chosen) !== reviewIn(before),
    }).toEqual({ sameTwice: true, samePhaseTwice: true, newAfterChoice: true })
  })

  it('should answer the same files read and settings as set across a choice, and new ones once the settings change and the read again lands', () => {
    // Arrange
    const before = reviewing()

    // Act
    const chosen = ImportState.apply(
      before,
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() })
    )
    const rereading = ImportState.apply(chosen, lifeLabsZoneChanged())
    const readAgain = reported(rereading, (generation) =>
      ImportEvent.ReadAgainLanded({
        generation,
        batchCopies: { formats: [], unrecognizedFiles: [] },
        plan: reviewIn(rereading).plan,
      })
    )

    // Assert
    expect({
      sameFilesReadAfterChoice: ImportState.filesReadOf(chosen) === ImportState.filesReadOf(before),
      sameSettingsAfterChoice:
        ImportState.settingsAsSetOf(chosen) === ImportState.settingsAsSetOf(before),
      sameFilesReadWhileRereading:
        ImportState.filesReadOf(rereading) === ImportState.filesReadOf(before),
      settingsWhileRereading: ImportState.settingsAsSetOf(rereading),
      settingsOnceReadAgain: ImportState.settingsAsSetOf(readAgain),
      newFilesReadOnceReadAgain:
        ImportState.filesReadOf(readAgain) !== ImportState.filesReadOf(before),
      noneBeforeAPlan: ImportState.filesReadOf(foldOf([])),
    }).toEqual({
      sameFilesReadAfterChoice: true,
      sameSettingsAfterChoice: true,
      sameFilesReadWhileRereading: true,
      settingsWhileRereading: Option.some({
        settings: SETTINGS_WITH_VANCOUVER,
        status: SettingsStatus.Rereading(),
      }),
      settingsOnceReadAgain: Option.some({
        settings: SETTINGS_WITH_VANCOUVER,
        status: SettingsStatus.Applied(),
      }),
      newFilesReadOnceReadAgain: true,
      noneBeforeAPlan: Option.none(),
    })
  })

  it('should answer the same pending work while the state awaits the same work, a choice meanwhile included, and one empty list of choices not kept outside reviewing and while none is unkept', () => {
    // Arrange
    const rereading = ImportState.apply(reviewing(), lifeLabsZoneChanged())

    // Act
    const chosen = ImportState.apply(
      rereading,
      ImportEvent.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() })
    )

    // Assert
    expect({
      sameWork: ImportState.pendingWorkOf(chosen) === ImportState.pendingWorkOf(rereading),
      sameNoneKeptOutsideReviewing:
        ImportState.choicesNotKeptOf(ImportState.initial(defaultFormatSettings)) ===
        ImportState.choicesNotKeptOf(foldOf([ImportEvent.FilesPicked({ picks: PICKS })])),
      sameNoneKeptAcrossAChoiceAndASettingsChange:
        ImportState.choicesNotKeptOf(chosen) === ImportState.choicesNotKeptOf(rereading) &&
        ImportState.choicesNotKeptOf(rereading) ===
          ImportState.choicesNotKeptOf(ImportState.initial(defaultFormatSettings)),
    }).toEqual({
      sameWork: true,
      sameNoneKeptOutsideReviewing: true,
      sameNoneKeptAcrossAChoiceAndASettingsChange: true,
    })
  })
})
