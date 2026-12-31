import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { RequestedSettings } from '../domain/index.ts'
import { PlanningMachine } from '../planning/index.ts'
import { prescription, sampleServer, tyraA } from '../testing/import-plan.test-helpers.ts'
import {
  BATCH,
  LIFELABS_DEFAULT,
  lifeLabsSettingsInZone,
  READ_AT,
  SETTINGS_BY_ID_WITH_VANCOUVER,
} from '../testing/planned-batch.test-helpers.ts'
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
import { initial, State } from './import-state.ts'
import { SettingsStatus } from './settings-status.ts'

/**
 * Covers the import's own events, through the import's apply: files
 * picked, file sets' settings changed, a read again asked, and starting
 * over, at each phase that takes them, with no server.
 */

describe('ImportMachine: files picked', () => {
  it('should change nothing and give no side effect when no files are picked', () => {
    // Arrange
    const choosing = initial

    // Act
    const picked = apply({ state: choosing, event: Event.FilesPicked({ picks: [] }) })

    // Assert
    expect({ same: picked.destination === choosing, sideEffects: picked.sideEffects }).toEqual({
      same: true,
      sideEffects: [],
    })
  })

  it('should plan the files picked from every phase, overtaking whatever was under way and aborting a read or a plan', () => {
    // Arrange
    const whileWriting = writing(reviewing())
    const states = [
      foldOf([Event.FilesPicked({ picks: PICKS })]),
      failed(),
      reviewing(),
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
    const readFiles = SideEffect.PlanningMachine({
      sideEffect: PlanningMachine.SideEffect.ReadFiles({ picks: PICKS }),
    })
    expect(
      picked.map(({ destination, sideEffects }) => ({ phase: destination._tag, sideEffects }))
    ).toEqual([
      { phase: 'Planning', sideEffects: [new Machine.AbortRunning(), readFiles] },
      { phase: 'Planning', sideEffects: [readFiles] },
      { phase: 'Planning', sideEffects: [readFiles] },
      { phase: 'Planning', sideEffects: [new Machine.AbortRunning(), readFiles] },
      { phase: 'Planning', sideEffects: [readFiles] },
      { phase: 'Planning', sideEffects: [readFiles] },
    ])
  })
})

describe('ImportMachine: settings changed and a read again asked', () => {
  it('should change nothing on a settings change while choosing files, there being no file set to set', () => {
    // Arrange / Act
    const changed = apply({ state: initial, event: lifeLabsZoneChanged() })

    // Assert
    expect({ same: changed.destination === initial, sideEffects: changed.sideEffects }).toEqual({
      same: true,
      sideEffects: [],
    })
  })

  it('should keep a settings change while writing, the write still awaited and nothing read again', () => {
    // Arrange
    const whileWriting = writing(reviewing())

    // Act
    const changed = apply({ state: whileWriting, event: lifeLabsZoneChanged() })

    // Assert
    const { destination } = changed
    expect({
      requestedSettings: destination._tag === 'Writing' ? destination.requestedSettings : null,
      writing: destination._tag === 'Writing' ? destination.writing : null,
      sideEffects: changed.sideEffects,
    }).toEqual({
      requestedSettings: SETTINGS_BY_ID_WITH_VANCOUVER,
      writing: whileWriting._tag === 'Writing' ? whileWriting.writing : null,
      sideEffects: [],
    })
  })

  it('should read the changed file set again while reviewing, the planned batch staying', () => {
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
            batch: { ...BATCH, readAt: READ_AT },
            settings: SETTINGS_BY_ID_WITH_VANCOUVER,
          }),
        }),
      ],
      sameReview: true,
    })
  })

  it('should read nothing again when a file set is set to settings equal to those it was read under, dropping and aborting a read again under way', () => {
    // Arrange — the default settings made again: equal, not the same object
    const setBack = lifeLabsSettingsInZone(LIFELABS_DEFAULT.timeZone)
    const states = [reviewing(), afterEvents(reviewing(), [lifeLabsZoneChanged()])]

    // Act
    const changed = states.map((state) => apply({ state, event: lifeLabsZoneChanged(setBack) }))

    // Assert
    expect({
      sameObject: setBack === LIFELABS_DEFAULT,
      changed: changed.map(({ destination, sideEffects }) => ({
        summary: summaryOf(destination),
        sideEffects,
      })),
    }).toEqual({
      sameObject: false,
      changed: [
        { summary: SETTLED, sideEffects: [] },
        { summary: SETTLED, sideEffects: [new Machine.AbortRunning()] },
      ],
    })
  })

  it('should start a read again under no changed settings when one is asked under the settings the batch was read under', () => {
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
            batch: { ...BATCH, readAt: READ_AT },
            settings: RequestedSettings.empty,
          }),
        }),
      ],
    })
  })

  it('should clear the choices not carried over as soon as a read again is asked, before it finishes', () => {
    // Arrange
    const readingAgain = afterEvents(reviewing(), [DONT_ADD_PRESCRIPTION, lifeLabsZoneChanged()])
    const landed = readAgainPlannedAs(readingAgain, planOf([tyraA, tyraB], sampleServer()))

    // Act
    const askedAgain = apply({ state: landed, event: Event.ReadAgainAsked() }).destination

    // Assert
    expect({
      before: summaryOf(landed).choicesNotCarriedOver,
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
  it('should drop everything, the settings set included, so the next read runs under the formats’ default settings', () => {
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
      startedOver: initial,
      sideEffects: [new Machine.AbortRunning()],
      pickedAgain: [
        SideEffect.PlanningMachine({
          sideEffect: PlanningMachine.SideEffect.ReadFiles({ picks: PICKS }),
        }),
      ],
    })
  })

  it('should go back to Picking from every phase but Picking, which it leaves as it is, aborting a read or a plan but not a write', () => {
    // Arrange
    const choosing = initial
    const whileWriting = writing(reviewing())
    const states = [
      foldOf([Event.FilesPicked({ picks: PICKS })]),
      failed(),
      reviewing(),
      afterEvents(reviewing(), [Event.ReadAgainAsked()]),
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
      from: states.map(({ _tag }) => _tag),
      to: startedOver.map(({ destination, sideEffects }) => ({
        phase: destination,
        sideEffects,
      })),
      atPickingUnchanged: atPicking.destination === choosing,
    }).toEqual({
      from: ['Planning', 'Failed', 'Reviewing', 'Reviewing', 'Writing', 'Done'],
      to: [
        { phase: State.Picking(), sideEffects: [new Machine.AbortRunning()] },
        { phase: State.Picking(), sideEffects: [] },
        { phase: State.Picking(), sideEffects: [] },
        { phase: State.Picking(), sideEffects: [new Machine.AbortRunning()] },
        { phase: State.Picking(), sideEffects: [] },
        { phase: State.Picking(), sideEffects: [] },
      ],
      atPickingUnchanged: true,
    })
  })
})
