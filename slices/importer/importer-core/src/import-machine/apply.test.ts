import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ReviewMachine } from '../review/index.ts'
import { storedTyra, tyraA } from '../testing/import-plan.test-helpers.ts'
import { WritingMachine } from '../writing/index.ts'
import { apply } from './apply.ts'
import { Event } from './import-event.ts'
import {
  DONT_ADD_PRESCRIPTION,
  failed,
  folded,
  foldOf,
  WRITE_ASKED,
  keyOf,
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
    } = WritingMachine.startWritingResources({
      resources: [storedTyra],
      derivedLiteralsCreated: [],
    })
    const events = [
      DONT_ADD_PRESCRIPTION,
      WRITE_ASKED,
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: write })),
    ]
    const whileWriting = writing(reviewing())
    const finished = apply({
      state: whileWriting,
      event: writingEvent(
        WritingMachine.Event.ResourcesWereWritten({ answers: writeOf(whileWriting) })
      ),
    }).destination
    const states = [foldOf([Event.FilesPicked({ picks: PICKS })]), failed(), finished]

    // Act
    const answered = states.map((state) => ({ state, after: folded(state, events) }))

    // Assert
    expect({
      phases: states.map(({ _tag }) => _tag),
      unchanged: answered.map(
        ({ state, after }) => after.destination === state && after.sideEffects.length === 0
      ),
    }).toEqual({
      phases: ['Planning', 'Failed', 'Done'],
      unchanged: [true, true, true],
    })
  })

  it('should give back the same state for a write’s answer while reviewing, and for a read again asked while writing', () => {
    // Arrange
    const reviewed = reviewing()
    const whileWriting = writing(reviewing())
    const write = writeOf(whileWriting)

    // Act
    const atReview = folded(reviewed, [
      writingEvent(WritingMachine.Event.ResourcesWereWritten({ answers: write })),
    ])
    const atWrite = folded(whileWriting, [Event.ReadAgainAsked()])

    // Assert
    expect({
      atReview: atReview.destination === reviewed && atReview.sideEffects.length === 0,
      atWrite: atWrite.destination === whileWriting && atWrite.sideEffects.length === 0,
    }).toEqual({ atReview: true, atWrite: true })
  })

  it('should take no choice, reset, existing record picked, edit or write asked while writing', () => {
    // Arrange
    const whileWriting = writing(reviewing())

    // Act
    const after = folded(whileWriting, [
      DONT_ADD_PRESCRIPTION,
      reviewEvent(ReviewMachine.Event.ChoicesReset({ keys: [keyOf(tyraA)] })),
      reviewEvent(
        ReviewMachine.Event.ExistingRecordPicked({ key: keyOf(tyraA), existing: storedTyra })
      ),
      reviewEvent(
        ReviewMachine.Event.RecordEditSet({ key: keyOf(tyraA), edit: Option.some(storedTyra) })
      ),
      WRITE_ASKED,
    ])

    // Assert
    expect({
      phase: whileWriting._tag,
      unchanged: after.destination === whileWriting,
      sideEffects: after.sideEffects,
    }).toEqual({
      phase: 'Writing',
      unchanged: true,
      sideEffects: [],
    })
  })
})
