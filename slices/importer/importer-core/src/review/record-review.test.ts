import { Equal } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  Difference,
  ImportPlan,
  IncomingResource,
  type FileSetRecord,
  RecordChoice,
  RecordDesignation,
  RecordKeyed,
  RecordReviewed,
} from '../domain/index.ts'
import {
  exactMatches,
  fileSetRecordOf,
  detached,
  prescriptionWire,
  serverHolding,
  SOURCE,
  stored,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { plannedBatchOf } from '../testing/planned-batch.test-helpers.ts'
import { planOf, resolvedOf } from '../testing/resolve-plan.test-helpers.ts'
import { type RecordReview, recordReviewOf } from './record-review.ts'
import { type Review, reviewOf, reviewWithPlan } from './review.ts'

/**
 * Covers what a review says of one record: its entry, label, referrers,
 * possible merges and suggested differences; that it answers the record
 * traits as its entry does; and that a choice that changes nothing for a
 * record leaves what the review says of it equal.
 */

const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })

/** Tyra from `a.har`, stating her gender and another birth date, found by identifier as `storedTyra`. */
const tyra = fileSetRecordOf(
  detached(tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' })),
  'tyra'
)

/** Two prescriptions for Tyra that match nothing. */
const prescriptions = [
  fileSetRecordOf(detached(prescriptionWire('rx-1', { system: SOURCE, value: 'dr-1' })), 'rx-1'),
  fileSetRecordOf(detached(prescriptionWire('rx-2', { system: SOURCE, value: 'dr-1' })), 'rx-2'),
] as const

/** The review of Tyra and her two prescriptions as read. */
const reviewAsRead = (): Review =>
  reviewOf(
    plannedBatchOf(
      planOf(
        [tyra, ...prescriptions],
        serverHolding([[RecordKeyed.keyOf(tyra), exactMatches(storedTyra)]])
      )
    )
  )

/** What `review` says of the record of `fileSetRecord`. */
const recordReviewOfFileSetRecord = (
  review: Review,
  fileSetRecord: FileSetRecord.Type
): RecordReview => recordReviewOf(review, resolvedOf(review.resolution, fileSetRecord))

/** `review` with the record of `fileSetRecord` given `choice`, resolved through its memo. */
const withChoice = (
  review: Review,
  fileSetRecord: FileSetRecord.Type,
  choice: RecordChoice.Type
): Review =>
  reviewWithPlan(review, ImportPlan.choose(review.plan, [RecordKeyed.keyOf(fileSetRecord)], choice))

describe('recordReviewOf', () => {
  it('should give a record’s entry, label, referrers, possible merges and the differences of its suggested merge', () => {
    // Arrange
    const review = reviewAsRead()
    const resolvedTyra = resolvedOf(review.resolution, tyra)

    // Act
    const tyraReview = recordReviewOfFileSetRecord(review, tyra)
    const prescriptionReview = recordReviewOfFileSetRecord(review, prescriptions[0])

    // Assert
    expect([
      {
        isTyraEntry: tyraReview.entry === resolvedTyra.entry,
        label: tyraReview.label,
        referrers: tyraReview.referrers,
        possibleMerges: tyraReview.possibleMerges.map(({ existing }) => existing),
        suggestedDifferences: tyraReview.suggestedDifferences,
      },
      {
        label: prescriptionReview.label,
        referrers: prescriptionReview.referrers,
        possibleMerges: prescriptionReview.possibleMerges.length,
        suggestedDifferences: prescriptionReview.suggestedDifferences,
      },
    ]).toEqual([
      {
        isTyraEntry: true,
        label: 'Update',
        referrers: 2,
        possibleMerges: [storedTyra],
        suggestedDifferences: [
          Difference.Overwrites({ field: 'birthDate' }),
          Difference.FillsGap({ field: 'gender' }),
        ],
      },
      { label: 'Create', referrers: 0, possibleMerges: 0, suggestedDifferences: [] },
    ])
  })

  it('should answer with its entry’s key, incoming resource, designation and review', () => {
    // Arrange
    const review = withChoice(reviewAsRead(), tyra, RecordChoice.DontAdd())

    // Act
    const tyraReview = recordReviewOfFileSetRecord(review, tyra)

    // Assert
    const { entry } = tyraReview
    expect({
      isSameKey: RecordKeyed.sameKey(tyraReview, entry),
      isSameResource:
        IncomingResource.resourceOf(tyraReview) === IncomingResource.resourceOf(entry),
      designation: RecordDesignation.designationOf(tyraReview),
      isSameReview: RecordReviewed.reviewOf(tyraReview) === RecordReviewed.reviewOf(entry),
      isChanged: RecordReviewed.isChanged(tyraReview),
    }).toEqual({
      isSameKey: true,
      isSameResource: true,
      designation: RecordDesignation.designationOf(entry),
      isSameReview: true,
      isChanged: true,
    })
  })

  it('should give a new but equal value for a record a choice changes nothing for, and an unequal one for the record chosen for', () => {
    // Arrange
    const review = reviewAsRead()
    const tyraBefore = recordReviewOfFileSetRecord(review, tyra)
    const prescriptionBefore = recordReviewOfFileSetRecord(review, prescriptions[1])

    // Act
    const chosen = withChoice(review, prescriptions[1], RecordChoice.DontAdd())
    const tyraAfter = recordReviewOfFileSetRecord(chosen, tyra)
    const prescriptionAfter = recordReviewOfFileSetRecord(chosen, prescriptions[1])

    // Assert
    expect([
      Equal.equals(tyraBefore, tyraAfter),
      tyraBefore === tyraAfter,
      Equal.equals(prescriptionBefore, prescriptionAfter),
    ]).toEqual([true, false, false])
  })
})
