import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  Difference,
  ImportPlan,
  type PlannedBatch,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
} from '../domain/index.ts'
import {
  countingMinter,
  detached,
  earlierIntoSharedTyra,
  exactMatches,
  fileSetRecordOf,
  laterIntoSharedTyra,
  prescription,
  samplePlan,
  sampleServer,
  serverHolding,
  sharedTyra,
  sharedTyraServer,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { prescribingImportOf } from '../testing/plan-at-scale.test-helpers.ts'
import { BATCH_READ_AGAIN, plannedBatchOf, READ_AT } from '../testing/planned-batch.test-helpers.ts'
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

const keyOf = RecordKeyed.keyOf

/** Tyra's Patient from `b.pdf`, which states her gender, as the sample plan's second file-set record of her. */
const tyraB = fileSetRecordOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'b.pdf')

/** The Review machine on the sample plan, with the prescription's choice not kept by the last read again. */
const withNotKept = (): ReviewMachine.State => ({
  ...ReviewMachine.startReviewing(plannedBatchOf(samplePlan())),
  choicesNotKept: [keyOf(prescription)],
  editsNotKept: [keyOf(tyraA)],
})

/** Tyra's Patient as a reviewer edited it: her gender stated. */
const tyraEdited = detached(tyraWire('tyra', { gender: 'female' }))

/** A plan in which two server Tyras are hers by identifier: her record is left for a reviewer. */
const undecidedTyraPlan = (): ImportPlan.Type =>
  planOf(
    [tyraA, tyraB],
    serverHolding([[keyOf(tyraA), exactMatches(storedTyraUnder('p-1'), storedTyraUnder('p-2'))]])
  )

/** `state` continuing at `next`, with no side effect. */
const continuesAt = (next: ReviewMachine.State): ReturnType<typeof ReviewMachine.apply> =>
  Machine.Outcome.Continues({ destination: next, sideEffects: [] })

describe('ReviewMachine.startReviewing, applyReadAgainStarted and applyReadAgainFinished', () => {
  it('should start with no choices or edits not kept, and clear them when a read again starts', () => {
    // Arrange
    const plannedBatch = plannedBatchOf(samplePlan())

    // Act / Assert
    expect([
      ReviewMachine.startReviewing(plannedBatch),
      ReviewMachine.applyReadAgainStarted({ state: withNotKept() }),
    ]).toEqual([
      { review: reviewOf(plannedBatch), choicesNotKept: [], editsNotKept: [] },
      { review: reviewOf(plannedBatch), choicesNotKept: [], editsNotKept: [] },
    ])
  })

  it('should put the planned batch a read again finished as under review with the reviewer’s choices kept, and the keys of the choices it could not keep', () => {
    // Arrange
    const before = ReviewMachine.startReviewing(
      plannedBatchOf(ImportPlan.choose(samplePlan(), [keyOf(prescription)], RecordChoice.DontAdd()))
    )
    const finished: PlannedBatch = {
      ...BATCH_READ_AGAIN,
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
      editsNotKept: [],
    })
  })

  it('should keep no edit through a read again, and give the keys of the records that were edited', () => {
    // Arrange
    const before = ReviewMachine.startReviewing(
      plannedBatchOf(ImportPlan.setEdit(samplePlan(), keyOf(tyraA), Option.some(tyraEdited)))
    )
    const finished: PlannedBatch = {
      ...BATCH_READ_AGAIN,
      readAt: READ_AT,
      plan: samplePlan(),
    }

    // Act
    const after = ReviewMachine.applyReadAgainFinished({ state: before, plannedBatch: finished })

    // Assert
    expect({
      edits: after.review.plan.entries.map(({ edit }) => edit),
      editsNotKept: after.editsNotKept,
    }).toEqual({
      edits: finished.plan.entries.map(() => Option.none()),
      editsNotKept: [keyOf(tyraA)],
    })
  })
})

describe('ReviewMachine.resumeReviewing', () => {
  it('should review the review it is given, the same object, with no choices or edits not kept', () => {
    // Arrange
    const { review } = withNotKept()

    // Act
    const resumed = ReviewMachine.resumeReviewing(review)

    // Assert
    expect({
      sameReview: resumed.review === review,
      choicesNotKept: resumed.choicesNotKept,
      editsNotKept: resumed.editsNotKept,
    }).toEqual({ sameReview: true, choicesNotKept: [], editsNotKept: [] })
  })
})

describe('ReviewMachine.apply: the reviewer’s choices', () => {
  it('should put a choice and a reset on the plan, clearing the choices and edits not kept', () => {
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
        editsNotKept: [],
      }),
      continuesAt({
        review: reviewOf({ ...read, plan: ImportPlan.reset(plan, keys) }),
        choicesNotKept: [],
        editsNotKept: [],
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
          RecordKeyed.sameKey(entry, keyOf(tyraA))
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
          plan: Option.getOrThrow(
            chooseExisting(countingMinter(), before.review.plan, keyOf(tyraA), picked)
          ),
        }),
        choicesNotKept: [],
        editsNotKept: [],
      })
    )
  })

  it('should make a merge into the existing record an edited record already merges into as chosen, keeping the edit', () => {
    // Arrange — Tyra, suggested a merge into her stored record, edited
    const key = keyOf(tyraA)
    const edit = detached(tyraWire('tyra', { gender: 'other' }))
    const before = ReviewMachine.startReviewing(
      plannedBatchOf(ImportPlan.setEdit(samplePlan(), key, Option.some(edit)))
    )
    const takingEveryField = RecordChoice.mergeTakingEveryField(storedTyra, [
      Difference.Overwrites({ field: 'gender' }),
    ])

    // Act
    const chosen = ReviewMachine.apply({
      state: before,
      event: Event.ChoiceMade({ keys: [key], choice: takingEveryField }),
    })

    // Assert
    expect(
      chosen._tag === 'Continues'
        ? Option.map(ImportPlan.get(chosen.destination.review.plan, key), (entry) => ({
            chosen: entry.chosen,
            edit: entry.edit,
          }))
        : Option.none()
    ).toEqual(Option.some({ chosen: Option.some(takingEveryField), edit: Option.some(edit) }))
  })

  it('should put an edit on the plan and take it away again, clearing the choices and edits not kept', () => {
    // Arrange
    const before = withNotKept()
    const key = keyOf(tyraA)

    // Act
    const edited = ReviewMachine.apply({
      state: before,
      event: Event.RecordEditSet({ key, edit: Option.some(tyraEdited) }),
    })
    const removed = ReviewMachine.apply({
      state: edited._tag === 'Continues' ? edited.destination : before,
      event: Event.RecordEditSet({ key, edit: Option.none() }),
    })

    // Assert
    const { plan, ...read } = before.review
    expect([edited, removed]).toEqual([
      continuesAt({
        review: reviewOf({ ...read, plan: ImportPlan.setEdit(plan, key, Option.some(tyraEdited)) }),
        choicesNotKept: [],
        editsNotKept: [],
      }),
      continuesAt({ review: reviewOf({ ...read, plan }), choicesNotKept: [], editsNotKept: [] }),
    ])
  })

  it('should be unchanged by an edit of a record the plan holds no entry for', () => {
    // Arrange
    const before = ReviewMachine.startReviewing(plannedBatchOf(planOf([tyraA])))

    // Act
    const applied = ReviewMachine.apply({
      state: before,
      event: Event.RecordEditSet({ key: keyOf(prescription), edit: Option.some(tyraEdited) }),
    })

    // Assert
    expect(applied).toEqual(Machine.Outcome.Unchanged())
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

describe('ReviewMachine.apply: Write asked', () => {
  it('should hand on its ready write’s resources', () => {
    // Arrange
    const before = withNotKept()
    const { write } = before.review

    // Act
    const asked = ReviewMachine.apply({ state: before, event: Event.WriteAsked() })

    // Assert
    expect(asked).toEqual(
      Machine.Outcome.Finished({ handedOn: write._tag === 'Ready' ? write.resources : [] })
    )
  })

  it('should hand on the resources of the write the review holds, resolving nothing again', () => {
    // Arrange
    const before = withNotKept()

    // Act
    const asked = ReviewMachine.apply({ state: before, event: Event.WriteAsked() })

    // Assert
    expect(
      asked._tag === 'Finished' &&
        before.review.write._tag === 'Ready' &&
        asked.handedOn === before.review.write.resources
    ).toBe(true)
  })

  it('should be unchanged by Write asked for a write that is blocked, and for one that writes nothing', () => {
    // Arrange
    const blocked = ReviewMachine.startReviewing(plannedBatchOf(undecidedTyraPlan()))
    const nothingToWrite = ReviewMachine.startReviewing(
      plannedBatchOf(
        ImportPlan.choose(planOf([tyraA, tyraB]), [keyOf(tyraA)], RecordChoice.DontAdd())
      )
    )

    // Act
    const asked = [blocked, nothingToWrite].map((state) =>
      ReviewMachine.apply({ state, event: Event.WriteAsked() })
    )

    // Assert
    expect(asked).toEqual([Machine.Outcome.Unchanged(), Machine.Outcome.Unchanged()])
  })
})

describe('ReviewMachine.editsRemovedBy', () => {
  /** The Review machine on `plan` with Tyra, suggested a merge into her stored record, and the prescription, suggested Save as new, each edited. */
  const withTyraAndPrescriptionEdited = (plan: ImportPlan.Type): ReviewMachine.State =>
    ReviewMachine.startReviewing(
      plannedBatchOf(
        ImportPlan.setEdit(
          ImportPlan.setEdit(plan, keyOf(tyraA), Option.some(tyraEdited)),
          keyOf(prescription),
          Option.some(prescription.resource)
        )
      )
    )

  it('should give the key of an edited record a choice moves into another merge or out of its merge, and none of one merged into the same existing record or kept among Save as new and Don’t add', () => {
    // Arrange
    const state = withTyraAndPrescriptionEdited(samplePlan())
    const tyra = keyOf(tyraA)
    const events = [
      Event.ChoiceMade({
        keys: [tyra],
        choice: RecordChoice.mergeTakingNoField(storedTyraUnder('p-9')),
      }),
      Event.ChoiceMade({ keys: [tyra], choice: RecordChoice.mergeTakingNoField(storedTyra) }),
      Event.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() }),
      Event.ChoiceMade({ keys: [tyra, keyOf(prescription)], choice: RecordChoice.DontAdd() }),
    ]

    // Act
    const removed = events.map((event) => ReviewMachine.editsRemovedBy({ state, event }))

    // Assert
    expect(removed).toEqual([[tyra], [], [], [tyra]])
  })

  it('should give the key of an edited record a reset moves back into its merge, and none of one a reset keeps at Save as new', () => {
    // Arrange — each not added, then edited
    const notAdded = ImportPlan.choose(
      samplePlan(),
      [keyOf(tyraA), keyOf(prescription)],
      RecordChoice.DontAdd()
    )
    const state = withTyraAndPrescriptionEdited(notAdded)

    // Act
    const removed = ReviewMachine.editsRemovedBy({
      state,
      event: Event.ChoicesReset({ keys: [keyOf(tyraA), keyOf(prescription)] }),
    })

    // Assert
    expect(removed).toEqual([keyOf(tyraA)])
  })

  it('should give the key of an edited record merged into another existing record picked for it, and none when the one picked is the one it merges into', () => {
    // Arrange
    const state = withTyraAndPrescriptionEdited(samplePlan())
    const tyra = keyOf(tyraA)

    // Act
    const removed = [storedTyraUnder('p-9'), storedTyra].map((existing) =>
      ReviewMachine.editsRemovedBy({
        state,
        event: Event.ExistingRecordPicked({ key: tyra, existing }),
      })
    )

    // Assert
    expect(removed).toEqual([[tyra], []])
  })

  it('should give the key of a later record’s edit into the same existing record when an earlier record’s choice or picked record changes what it contributes', () => {
    // Arrange — the earlier record not added, the later one edited, both found as shared Tyra
    const earlier = keyOf(earlierIntoSharedTyra)
    const later = keyOf(laterIntoSharedTyra)
    const state = ReviewMachine.startReviewing(
      plannedBatchOf(
        ImportPlan.setEdit(
          ImportPlan.choose(
            planOf([earlierIntoSharedTyra, laterIntoSharedTyra], sharedTyraServer()),
            [earlier],
            RecordChoice.DontAdd()
          ),
          later,
          Option.some(tyraEdited)
        )
      )
    )
    const events = [
      Event.ChoiceMade({ keys: [earlier], choice: RecordChoice.mergeTakingNoField(sharedTyra) }),
      Event.ChoicesReset({ keys: [earlier] }),
      Event.ExistingRecordPicked({ key: earlier, existing: sharedTyra }),
      Event.ChoiceMade({ keys: [earlier], choice: RecordChoice.SaveAsNewRecord() }),
    ]

    // Act
    const removed = events.map((event) => ReviewMachine.editsRemovedBy({ state, event }))

    // Assert
    expect(removed).toEqual([[later], [later], [later], []])
  })

  it('should give none for an event the machine is unchanged by, or finishes on', () => {
    // Arrange — the prescription is not in the plan of Tyra alone
    const tyraAlone = withTyraAndPrescriptionEdited(planOf([tyraA]))
    const sample = withTyraAndPrescriptionEdited(samplePlan())

    // Act
    const removed = [
      ReviewMachine.editsRemovedBy({
        state: tyraAlone,
        event: Event.ExistingRecordPicked({ key: keyOf(prescription), existing: storedTyra }),
      }),
      ReviewMachine.editsRemovedBy({ state: sample, event: Event.WriteAsked() }),
    ]

    // Assert
    expect(removed).toEqual([[], []])
  })
})

describe('ReviewMachine.referrersRetargetedBy', () => {
  it('should give the referrers of a record a choice or a pick lands elsewhere, and none of one it leaves where it lands', () => {
    // Arrange — Tyra, whom the prescription references, suggested a merge into her stored record
    const state = ReviewMachine.startReviewing(plannedBatchOf(samplePlan()))
    const tyra = keyOf(tyraA)
    const events = [
      Event.ChoiceMade({ keys: [tyra], choice: RecordChoice.DontAdd() }),
      Event.ChoiceMade({ keys: [tyra], choice: RecordChoice.SaveAsNewRecord() }),
      Event.ChoiceMade({
        keys: [tyra],
        choice: RecordChoice.mergeTakingNoField(storedTyraUnder('p-9')),
      }),
      Event.ExistingRecordPicked({ key: tyra, existing: storedTyraUnder('p-9') }),
      Event.ChoiceMade({ keys: [tyra], choice: RecordChoice.mergeTakingNoField(storedTyra) }),
      Event.ExistingRecordPicked({ key: tyra, existing: storedTyra }),
      Event.ChoicesReset({ keys: [tyra] }),
      Event.RecordEditSet({ key: tyra, edit: Option.some(tyraEdited) }),
      Event.ChoiceMade({ keys: [keyOf(prescription)], choice: RecordChoice.DontAdd() }),
      Event.WriteAsked(),
    ]

    // Act
    const retargeted = events.map((event) => ReviewMachine.referrersRetargetedBy({ state, event }))

    // Assert
    expect(retargeted).toEqual([
      [keyOf(prescription)],
      [keyOf(prescription)],
      [keyOf(prescription)],
      [keyOf(prescription)],
      [],
      [],
      [],
      [],
      [],
      [],
    ])
  })

  it('should give the referrers of a record a reset lands back where its suggestion lands it', () => {
    // Arrange — Tyra not added
    const state = ReviewMachine.startReviewing(
      plannedBatchOf(ImportPlan.choose(samplePlan(), [keyOf(tyraA)], RecordChoice.DontAdd()))
    )

    // Act
    const retargeted = [
      ReviewMachine.referrersRetargetedBy({
        state,
        event: Event.ChoicesReset({ keys: [keyOf(tyraA)] }),
      }),
      ReviewMachine.referrersRetargetedBy({
        state,
        event: Event.ChoiceMade({ keys: [keyOf(tyraA)], choice: RecordChoice.DontAdd() }),
      }),
    ]

    // Assert
    expect(retargeted).toEqual([[keyOf(prescription)], []])
  })

  it('should count every record that references the records a choice lands elsewhere, each once', () => {
    // Arrange — Tyra, 20 Practitioners and 200 prescriptions, each naming Tyra and one Practitioner
    const plan = planOf(prescribingImportOf(200))
    const state = ReviewMachine.startReviewing(plannedBatchOf(plan))
    const [tyra, practitioner] = plan.entries.map(keyOf)
    if (tyra === undefined || practitioner === undefined) throw new Error('no entries')
    const dontAdd = (keys: readonly RecordKey.Type[]): ReviewMachine.Event =>
      Event.ChoiceMade({ keys, choice: RecordChoice.DontAdd() })

    // Act
    const counts = [[tyra], [practitioner], [tyra, practitioner]].map(
      (keys) => ReviewMachine.referrersRetargetedBy({ state, event: dontAdd(keys) }).length
    )

    // Assert — every prescription names Tyra, and one in 20 names the Practitioner
    expect(counts).toEqual([200, 10, 200])
  })
})
