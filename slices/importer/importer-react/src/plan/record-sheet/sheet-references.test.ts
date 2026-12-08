import { RecordReferences } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { describe, expect, it } from 'vite-plus/test'

import {
  asRead,
  keyOf,
  referrersIn,
  reviewOfSharedIdentifier,
} from './record-sheet.test-helpers.ts'

/**
 * Covers the records a sheet reads as referencing its record: the
 * referrers the plan counts, each once, by the top-level fields it
 * references the record in.
 */

/** The referrers of `review`'s record titled `title`: each one's title, type and fields. */
const shownReferrersOf = (review: Review, title: string): readonly unknown[] =>
  referrersIn(review, title).map(({ record, fields }) => ({
    title: record.title,
    type: record.resourceType,
    fields,
  }))

describe('SheetReferences.referrersOf', () => {
  it('is the records the plan counts as referencing the record, each by the field it does so in', () => {
    expect(shownReferrersOf(asRead(), 'U0')).toEqual([
      { title: 'Weight 0', type: 'Observation', fields: ['subject'] },
    ])
  })

  it('is none for a record the plan counts no referrer of', () => {
    expect(shownReferrersOf(asRead(), 'Rx 1')).toEqual([])
  })

  it('lists a referrer once, with each top-level field it references the record in once, however many references the field holds', () => {
    expect(shownReferrersOf(reviewOfSharedIdentifier(), 'Bea')).toEqual([
      { title: 'Weight', type: 'Observation', fields: ['performer', 'subject'] },
    ])
  })

  it('counts no referrer for a record that carries an identifier the plan names another record by', () => {
    // Arrange — Ann, first in plan order, carries Bea's key identifier as her second
    const review = reviewOfSharedIdentifier()

    expect({
      planCountsForAnn: RecordReferences.referrersOf(
        review.plan.recordReferences,
        keyOf(review, 'Ann')
      ).length,
      planCountsForBea: RecordReferences.referrersOf(
        review.plan.recordReferences,
        keyOf(review, 'Bea')
      ).length,
      referrersOfAnn: shownReferrersOf(review, 'Ann'),
    }).toEqual({ planCountsForAnn: 0, planCountsForBea: 1, referrersOfAnn: [] })
  })
})
