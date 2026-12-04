import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Equal, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ImportPlan, type PlannedBatch, RecordChoice, PlacedResource } from '../domain/index.ts'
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
} from '../testing/import-plan.test-helpers.ts'
import {
  BATCH_READ_AGAIN,
  plannedBatchOf,
  READ_AT,
  SETTINGS_WITH_VANCOUVER,
} from '../testing/planned-batch.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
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
      { review: reviewOf(plannedBatch), choicesNotKept: [] },
      { review: reviewOf(plannedBatch), choicesNotKept: [] },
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
      from: before.review.plan,
      onto: finished.plan,
    })
    expect(after).toEqual({
      review: reviewOf({ ...finished, plan: planWithChoicesKept }),
      choicesNotKept: [keyOf(prescription)],
    })
  })
})

describe('ReviewMachine.resumeReviewing', () => {
  it('should review the review it is given, the same object, with no choices not kept', () => {
    // Arrange
    const { review } = withNotKept()

    // Act
    const resumed = ReviewMachine.resumeReviewing(review)

    // Assert
    expect({
      sameReview: resumed.review === review,
      choicesNotKept: resumed.choicesNotKept,
    }).toEqual({ sameReview: true, choicesNotKept: [] })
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
    const { plan, ...read } = before.review
    expect([chosen, reset]).toEqual([
      continuesAt({
        review: reviewOf({ ...read, plan: ImportPlan.choose(plan, keys, RecordChoice.DontAdd()) }),
        choicesNotKept: [],
      }),
      continuesAt({
        review: reviewOf({ ...read, plan: ImportPlan.reset(plan, keys) }),
        choicesNotKept: [],
      }),
    ])
  })

  it('should resolve a record the choice does not touch as the same object it was', () => {
    // Arrange
    const before = ReviewMachine.startReviewing(plannedBatchOf(samplePlan()))

    // Act
    const chosen = ReviewMachine.apply({
      state: before,
      event: Event.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() }),
    })

    // Assert
    const tyraOf = (state: ReviewMachine.State): unknown =>
      Option.getOrThrow(
        Arr.findFirst(state.review.resolution, ({ entry }) =>
          Equal.equals(entry.record.key, keyOf(tyraA))
        )
      )
    expect(chosen._tag === 'Continues' && tyraOf(chosen.destination) === tyraOf(before)).toBe(true)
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
        review: reviewOf({
          ...before.review,
          plan: Option.getOrThrow(chooseExisting(before.review.plan, keyOf(tyraA), picked)),
        }),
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
  it('should hand on the review and its ready write’s resources', () => {
    // Arrange
    const before = withNotKept()
    const { write } = before.review

    // Act
    const asked = ReviewMachine.apply({ state: before, event: Event.ImportAsked() })

    // Assert
    expect({
      asked,
      sameReview: asked._tag === 'Finished' && asked.handedOn.review === before.review,
    }).toEqual({
      asked: Machine.Outcome.Finished({
        handedOn: {
          review: before.review,
          resources: write._tag === 'Ready' ? write.resources : [],
        },
      }),
      sameReview: true,
    })
  })

  it('should hand on the resources of the write the review holds, resolving nothing again', () => {
    // Arrange
    const before = withNotKept()

    // Act
    const asked = ReviewMachine.apply({ state: before, event: Event.ImportAsked() })

    // Assert
    expect(
      asked._tag === 'Finished' &&
        before.review.write._tag === 'Ready' &&
        asked.handedOn.resources === before.review.write.resources
    ).toBe(true)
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
