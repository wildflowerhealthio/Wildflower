import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { defaultFormatSettings } from '../formats/index.ts'
import { PlanningMachine } from '../planning/index.ts'
import { prescription, sampleServer, tyraA } from '../testing/import-plan.test-helpers.ts'
import { BATCH, READ_AT, SETTINGS_WITH_VANCOUVER } from '../testing/planned-batch.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
import { WritingMachine } from '../writing/index.ts'
import { apply } from './apply.ts'
import { Event } from './import-event.ts'
import { SideEffect } from './import-side-effect.ts'
import {
  afterEvents,
  DONT_ADD_PRESCRIPTION,
  failed,
  foldOf,
  keyOf,
  lifeLabsZoneChanged,
  PICKS,
  reviewAt,
  readAgainPlannedAs,
  reviewing,
  SETTLED,
  summaryOf,
  tyraB,
  writeOf,
  writing,
  writingEvent,
} from './import-state.test-helpers.ts'
import { initial, Phase } from './import-state.ts'
import { SettingsStatus } from './settings-status.ts'

/**
 * Covers the import's own events, through the import's apply: files
 * picked, a format's settings changed, a read again asked, and starting
 * over, at each phase that takes them, with no server.
 */

describe('ImportMachine: files picked', () => {
  it('should change nothing and give no side effect when no files are picked', () => {
    // Arrange
    const choosing = initial(defaultFormatSettings)

    // Act
    const picked = apply({ state: choosing, event: Event.FilesPicked({ picks: [] }) })

    // Assert
    expect({ same: picked.destination === choosing, sideEffects: picked.sideEffects }).toEqual({
      same: true,
      sideEffects: [],
    })
  })

  it('should plan the files picked from every phase, overtaking whatever was under way', () => {
    // Arrange
    const whileWriting = writing(reviewing())
    const states = [
      foldOf([Event.FilesPicked({ picks: PICKS })]),
      failed(),
      apply({ state: reviewing(), event: lifeLabsZoneChanged() }).destination,
      whileWriting,
      apply({
        state: whileWriting,
        event: writingEvent(
          WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(whileWriting) })
        ),
      }).destination,
    ]

    // Act
    const picked = states.map((state) =>
      apply({ state, event: Event.FilesPicked({ picks: PICKS }) })
    )

    // Assert
    expect(
      picked.map(({ destination, sideEffects }) => ({
        phase: destination.phase._tag,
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

describe('ImportMachine: settings changed and a read again asked', () => {
  it('should keep a settings change while choosing files, reading nothing again', () => {
    // Arrange / Act
    const changed = apply({ state: initial(defaultFormatSettings), event: lifeLabsZoneChanged() })

    // Assert
    expect({
      settings: changed.destination.settings,
      phase: changed.destination.phase,
      sideEffects: changed.sideEffects,
    }).toEqual({
      settings: SETTINGS_WITH_VANCOUVER,
      phase: Phase.Picking(),
      sideEffects: [],
    })
  })

  it('should keep a settings change while writing, the write still awaited and nothing read again', () => {
    // Arrange
    const whileWriting = writing(reviewing())

    // Act
    const changed = apply({ state: whileWriting, event: lifeLabsZoneChanged() })

    // Assert
    expect({
      settings: changed.destination.settings,
      isSamePhase: changed.destination.phase === whileWriting.phase,
      sideEffects: changed.sideEffects,
    }).toEqual({
      settings: SETTINGS_WITH_VANCOUVER,
      isSamePhase: true,
      sideEffects: [],
    })
  })

  it('should read the changed format again while reviewing, the planned batch staying', () => {
    // Arrange
    const before = reviewing()

    // Act
    const changed = apply({ state: before, event: lifeLabsZoneChanged() })

    // Assert
    expect({
      summary: summaryOf(changed.destination),
      sideEffects: changed.sideEffects,
      sameReview: reviewAt(changed.destination) === reviewAt(before),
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
      sameReview: true,
    })
  })

  it('should start a read again of no format when a read again is asked under the settings the batch was read under', () => {
    // Arrange
    const before = reviewing()

    // Act
    const asked = apply({ state: before, event: Event.ReadAgainAsked() })

    // Assert
    expect({ summary: summaryOf(asked.destination), sideEffects: asked.sideEffects }).toEqual({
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

  it('should clear the choices not kept as soon as a read again is asked, before it finishes', () => {
    // Arrange
    const readingAgain = afterEvents(reviewing(), [DONT_ADD_PRESCRIPTION, lifeLabsZoneChanged()])
    const landed = readAgainPlannedAs(readingAgain, planOf([tyraA, tyraB], sampleServer()))

    // Act
    const askedAgain = apply({ state: landed, event: Event.ReadAgainAsked() }).destination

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
})

describe('ImportMachine: starting over', () => {
  it('should drop everything but the settings, which the next read runs under', () => {
    // Arrange
    const reviewed = afterEvents(reviewing(), [lifeLabsZoneChanged()])

    // Act
    const startedOver = apply({ state: reviewed, event: Event.StartedOver() })
    const pickedAgain = apply({
      state: startedOver.destination,
      event: Event.FilesPicked({ picks: PICKS }),
    })

    // Assert
    expect({
      startedOver: startedOver.destination,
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
    const whileWriting = writing(reviewing())
    const states = [
      foldOf([Event.FilesPicked({ picks: PICKS })]),
      failed(),
      reviewing(),
      whileWriting,
      apply({
        state: whileWriting,
        event: writingEvent(
          WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(whileWriting) })
        ),
      }).destination,
    ]

    // Act
    const startedOver = states.map((state) => apply({ state, event: Event.StartedOver() }))
    const atPicking = apply({ state: choosing, event: Event.StartedOver() })

    // Assert
    expect({
      from: states.map(({ phase }) => phase._tag),
      to: startedOver.map(({ destination, sideEffects }) => ({
        phase: destination.phase,
        sideEffects,
      })),
      atPickingUnchanged: atPicking.destination === choosing,
    }).toEqual({
      from: ['Planning', 'Failed', 'Reviewing', 'Writing', 'Done'],
      to: Array.from({ length: 5 }, () => ({
        phase: Phase.Picking(),
        sideEffects: [],
      })),
      atPickingUnchanged: true,
    })
  })
})
