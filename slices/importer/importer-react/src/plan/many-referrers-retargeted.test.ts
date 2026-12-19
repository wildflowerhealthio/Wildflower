import {
  type ImportPlan,
  RecordChoice,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  MANY_REFERRERS_RETARGETED,
  referrersRetargetedIfMany,
} from './many-referrers-retargeted.ts'
import { batchOf, READ_AT, referencedTyraPlanOf } from './plan.test-helpers.ts'

/** The Review machine started reviewing `plan`. */
const reviewingOf = (plan: ImportPlan.Type): ReviewMachine.State =>
  ReviewMachine.startReviewing({ ...batchOf(plan), readAt: READ_AT, plan })

/** How many referrers `referrersRetargetedIfMany` gives for `choice` of the record at `index` of `state`'s plan; `None` when it gives none. */
const retargetedCountOf = (
  state: ReviewMachine.State,
  index: number,
  choice: RecordChoice.Type
): Option.Option<number> => {
  const entry = state.review.plan.entries[index]
  if (entry === undefined) throw new Error(`No entry at ${index}`)
  return Option.map(
    referrersRetargetedIfMany({
      state,
      change: ReviewMachine.Event.ChoiceMade({ keys: [RecordKeyed.keyOf(entry)], choice }),
    }),
    (referrers) => referrers.length
  )
}

describe('referrersRetargetedIfMany', () => {
  it('should give the referrers of a record a choice lands elsewhere from as many as the threshold, and none below it', () => {
    // Arrange — Tyra, suggested Save as new, referenced by one fewer than the threshold, and by the threshold
    const fewer = reviewingOf(referencedTyraPlanOf(MANY_REFERRERS_RETARGETED - 1))
    const many = reviewingOf(referencedTyraPlanOf(MANY_REFERRERS_RETARGETED))

    // Act
    const counts = [
      retargetedCountOf(fewer, 0, RecordChoice.DontAdd()),
      retargetedCountOf(many, 0, RecordChoice.DontAdd()),
    ]

    // Assert
    expect(counts).toEqual([Option.none(), Option.some(MANY_REFERRERS_RETARGETED)])
  })

  it('should give none for a choice that leaves a much-referenced record where it lands, or lands a record no one references elsewhere', () => {
    // Arrange
    const many = reviewingOf(referencedTyraPlanOf(MANY_REFERRERS_RETARGETED))

    // Act
    const counts = [
      retargetedCountOf(many, 0, RecordChoice.SaveAsNewRecord()),
      retargetedCountOf(many, 1, RecordChoice.DontAdd()),
    ]

    // Assert
    expect(counts).toEqual([Option.none(), Option.none()])
  })
})
