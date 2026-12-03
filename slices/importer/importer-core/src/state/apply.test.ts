import { describe, expect, it } from 'vite-plus/test'

import * as ReviewMachine from '../phases/review-machine.ts'
import * as WritingMachine from '../phases/writing-machine.ts'
import { storedTyra, tyraA } from '../pipeline/plan/import-plan.test-helpers.ts'
import { SETTINGS_WITH_VANCOUVER } from '../pipeline/plan/planned-batch.test-helpers.ts'
import { apply } from './apply.ts'
import { Event } from './import-event.ts'
import {
  DONT_ADD_PRESCRIPTION,
  failed,
  folded,
  foldOf,
  IMPORT_ASKED,
  keyOf,
  lifeLabsZoneChanged,
  PICKS,
  reviewEvent,
  reviewing,
  writeOf,
  writing,
  writingEvent,
} from './import-state.test-helpers.ts'

/**
 * Covers the import's apply routing an event at a phase it does not act
 * at: it gives back the same state, with no side effect.
 */

describe('ImportMachine: an event for a phase the import is not at', () => {
  it('should give back the same state for the reviewer’s and the write’s events while planning, failed or done', () => {
    // Arrange
    const {
      destination: { waitingOn: write },
    } = WritingMachine.startWritingResources([storedTyra])
    const events = [
      DONT_ADD_PRESCRIPTION,
      IMPORT_ASKED,
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: write })),
    ]
    const importing = writing(reviewing())
    const finished = apply({
      state: importing,
      event: writingEvent(
        WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(importing) })
      ),
    }).destination
    const states = [foldOf([Event.FilesPicked({ picks: PICKS })]), failed(), finished]

    // Act
    const answered = states.map((state) => ({ state, after: folded(state, events) }))

    // Assert
    expect({
      phases: states.map(({ phase }) => phase._tag),
      unchanged: answered.map(
        ({ state, after }) => after.destination === state && after.sideEffects.length === 0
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
    const changedAtWrite = apply({ state: importing, event: lifeLabsZoneChanged() })

    // Assert
    expect({
      atReview: atReview.destination === reviewed && atReview.sideEffects.length === 0,
      atWrite: atWrite.destination === importing && atWrite.sideEffects.length === 0,
      changedAtWrite: {
        phase: changedAtWrite.destination.phase === importing.phase,
        settings: changedAtWrite.destination.settings,
        sideEffects: changedAtWrite.sideEffects,
      },
    }).toEqual({
      atReview: true,
      atWrite: true,
      changedAtWrite: { phase: true, settings: SETTINGS_WITH_VANCOUVER, sideEffects: [] },
    })
  })

  it('should take no choice, reset or existing record picked while writing', () => {
    // Arrange
    const importing = writing(reviewing())

    // Act
    const after = folded(importing, [
      DONT_ADD_PRESCRIPTION,
      reviewEvent(ReviewMachine.Event.ChoicesReset({ keys: [keyOf(tyraA)] })),
      reviewEvent(
        ReviewMachine.Event.ExistingRecordPicked({ key: keyOf(tyraA), existing: storedTyra })
      ),
    ])

    // Assert
    expect({ phase: importing.phase._tag, unchanged: after.destination === importing }).toEqual({
      phase: 'Writing',
      unchanged: true,
    })
  })
})
