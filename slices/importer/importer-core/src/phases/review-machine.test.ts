import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as PlacedResource from '../pipeline/3-place/placed-resource.ts'
import { planOf } from '../pipeline/7-resolve/resolve-plan.test-helpers.ts'
import {
  candidate,
  copyOf,
  detached,
  prescription,
  samplePlan,
  sampleServer,
  serverHolding,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
} from '../pipeline/plan/import-plan.test-helpers.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import {
  BATCH_READ_AGAIN,
  plannedBatchOf,
  READ_AT,
  SETTINGS_WITH_VANCOUVER,
} from '../pipeline/plan/planned-batch.test-helpers.ts'
import type { PlannedBatch } from '../pipeline/plan/planned-batch.ts'
import * as RecordChoice from '../pipeline/plan/record-choice.ts'
import { chooseExisting } from './choose-existing.ts'
import { keepChoices } from './keep-choices.ts'
import * as ReviewMachine from './review-machine.ts'
import { reviewOf } from './review.ts'

/**
 * Covers the Review machine: how it starts, how a read again starts and
 * finishes beside it, and its apply event by event: what each choice does
 * to the plan, and when Import hands on the batch ready to write.
 */

const { Event } = ReviewMachine

const keyOf = PlacedResource.recordKeyOf

/** Tyra's Patient from `b.pdf`, which states her gender, as the sample plan's second copy of her. */
const tyraB = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'b.pdf')

/** The Review machine on the sample plan, with the prescription's choice not kept by the last read again. */
const withNotKept = (): ReviewMachine.State => ({
  ...ReviewMachine.startReviewing(plannedBatchOf(samplePlan())),
  choicesNotKept: [keyOf(prescription)],
})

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

/** `state` continuing at `next`, with no side effect. */
const continuesAt = (next: ReviewMachine.State): ReturnType<typeof ReviewMachine.apply> =>
  Machine.Outcome.Continues({ destination: next, sideEffects: [] })

describe('ReviewMachine.startReviewing, applyReadAgainStarted and applyReadAgainFinished', () => {
  it('should start with no choices not kept, and clear them when a read again starts', () => {
    // Arrange
    const plannedBatch = plannedBatchOf(samplePlan())

    // Act / Assert
    expect([
      ReviewMachine.startReviewing(plannedBatch),
      ReviewMachine.applyReadAgainStarted({ state: withNotKept() }),
    ]).toEqual([
      { plannedBatch, choicesNotKept: [] },
      { plannedBatch, choicesNotKept: [] },
    ])
  })

  it('should put the planned batch a read again finished as under review with the reviewer’s choices kept, and the keys of the choices it could not keep', () => {
    // Arrange
    const before = ReviewMachine.startReviewing(
      plannedBatchOf(ImportPlan.choose(samplePlan(), [keyOf(prescription)], RecordChoice.DontAdd()))
    )
    const finished: PlannedBatch = {
      batchCopies: BATCH_READ_AGAIN,
      settings: SETTINGS_WITH_VANCOUVER,
      readAt: READ_AT,
      plan: planOf([tyraA], sampleServer()),
    }

    // Act
    const after = ReviewMachine.applyReadAgainFinished({ state: before, plannedBatch: finished })

    // Assert
    const { plan: planWithChoicesKept } = keepChoices({
      from: before.plannedBatch.plan,
      onto: finished.plan,
    })
    expect(after).toEqual({
      plannedBatch: { ...finished, plan: planWithChoicesKept },
      choicesNotKept: [keyOf(prescription)],
    })
  })
})

describe('ReviewMachine.apply: the reviewer’s choices', () => {
  it('should put a choice and a reset on the plan, clearing the choices not kept', () => {
    // Arrange
    const before = withNotKept()
    const keys = [keyOf(prescription)]

    // Act
    const chosen = ReviewMachine.apply({
      state: before,
      event: Event.ChoiceMade({ keys, choice: RecordChoice.DontAdd() }),
    })
    const reset = ReviewMachine.apply({
      state: { ...before, choicesNotKept: [keyOf(tyraA)] },
      event: Event.ChoicesReset({ keys }),
    })

    // Assert
    const { plan } = before.plannedBatch
    expect([chosen, reset]).toEqual([
      continuesAt({
        plannedBatch: {
          ...before.plannedBatch,
          plan: ImportPlan.choose(plan, keys, RecordChoice.DontAdd()),
        },
        choicesNotKept: [],
      }),
      continuesAt({
        plannedBatch: { ...before.plannedBatch, plan: ImportPlan.reset(plan, keys) },
        choicesNotKept: [],
      }),
    ])
  })

  it('should merge a record into the existing record picked for it by the rule for a picked record, clearing the choices not kept', () => {
    // Arrange
    const before = withNotKept()
    const picked = storedTyraUnder('p-9')

    // Act
    const merged = ReviewMachine.apply({
      state: before,
      event: Event.ExistingRecordPicked({ key: keyOf(tyraA), existing: picked }),
    })

    // Assert
    expect(merged).toEqual(
      continuesAt({
        plannedBatch: {
          ...before.plannedBatch,
          plan: Option.getOrThrow(chooseExisting(before.plannedBatch.plan, keyOf(tyraA), picked)),
        },
        choicesNotKept: [],
      })
    )
  })

  it('should be unchanged by an existing record picked for a record the plan holds no entry for', () => {
    // Arrange
    const before = ReviewMachine.startReviewing(plannedBatchOf(planOf([tyraA])))

    // Act
    const applied = ReviewMachine.apply({
      state: before,
      event: Event.ExistingRecordPicked({ key: keyOf(prescription), existing: storedTyra }),
    })

    // Assert
    expect(applied).toEqual(Machine.Outcome.Unchanged())
  })
})

describe('ReviewMachine.apply: Import asked', () => {
  it('should hand on the planned batch and its ready write’s resources', () => {
    // Arrange
    const before = withNotKept()
    const { write } = reviewOf(before.plannedBatch)

    // Act
    const asked = ReviewMachine.apply({ state: before, event: Event.ImportAsked() })

    // Assert
    expect({
      asked,
      samePlannedBatch:
        asked._tag === 'Finished' && asked.handedOn.plannedBatch === before.plannedBatch,
    }).toEqual({
      asked: Machine.Outcome.Finished({
        handedOn: {
          plannedBatch: before.plannedBatch,
          resources: write._tag === 'Ready' ? write.resources : [],
        },
      }),
      samePlannedBatch: true,
    })
  })

  it('should be unchanged by Import asked for a write that is blocked, and for one that writes nothing', () => {
    // Arrange
    const blocked = ReviewMachine.startReviewing(plannedBatchOf(undecidedTyraPlan()))
    const nothingToWrite = ReviewMachine.startReviewing(
      plannedBatchOf(
        ImportPlan.choose(planOf([tyraA, tyraB]), [keyOf(tyraA)], RecordChoice.DontAdd())
      )
    )

    // Act
    const asked = [blocked, nothingToWrite].map((state) =>
      ReviewMachine.apply({ state, event: Event.ImportAsked() })
    )

    // Assert
    expect(asked).toEqual([Machine.Outcome.Unchanged(), Machine.Outcome.Unchanged()])
  })
})
