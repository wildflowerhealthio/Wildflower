import { renderHook } from '@testing-library/react'
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type IncomingRecord,
  PlanEntry,
  RecordChoice,
  RecordReferences,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { recordWithCandidatesGraded } from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as PlanPageMemo from '../plan-page-memo.ts'
import {
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  READ_AT,
  reviewedPlanOf,
} from '../plan.test-helpers.ts'
import {
  asRead,
  keyOf,
  referrersIn,
  resolvedOf,
  reviewOfReferenced,
  reviewOfSharedIdentifier,
} from './record-sheet.test-helpers.ts'
import { useReferrers } from './use-referrers.ts'

/**
 * Covers `referrersOf` and `useReferrers`: the records the plan counts as
 * referencing a record, by any reference that names it, each once, by the
 * top-level fields it references the record in, with the display each keeps.
 */

/** The referrers of `review`'s record titled `title`: each one's title, type and fields. */
const shownReferrersOf = (review: Review, title: string): readonly unknown[] =>
  referrersIn(review, title).map(({ record, fields }) => ({
    title: record.title,
    type: record.resourceType,
    fields: fields.map(({ field }) => field),
  }))

/** A plan entry of `record`, its suggested choice `choice`. */
const entryOf = (record: IncomingRecord.Type, choice: RecordChoice.Type): PlanEntry.Type =>
  PlanEntry.make(
    recordWithCandidatesGraded(countingMinter(), {
      record,
      searchResult: ResourceMatch.NothingFound(),
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(Option.some(choice), Suggestion.NoMatch())
  )

describe('referrersOf', () => {
  it('is the records that reference the record, each by the field it does so in', () => {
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

  it('is a record that references the record by its provisional literal alone, which the plan counts as its referrer', () => {
    // Arrange — the weight names Pat by the literal Pat was placed under, not by an identifier
    const pat = incomingRecordOf(
      { resourceType: 'Patient', name: [{ family: 'Park', given: ['Pat'] }] },
      'Pat'
    )
    const weight = incomingRecordOf(
      {
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'Weight' },
        subject: { reference: Arr.headNonEmpty(pat.provisionalLiterals) },
      },
      'Weight'
    )
    const review = reviewedPlanOf(
      planOfEntries([
        entryOf(pat, RecordChoice.DontAdd()),
        entryOf(weight, RecordChoice.SaveAsNewRecord()),
      ])
    )

    expect({
      planCounts: RecordReferences.referrersOf(review.plan.recordReferences, keyOf(review, 'Pat'))
        .length,
      referrers: shownReferrersOf(review, 'Pat'),
    }).toEqual({
      planCounts: 1,
      referrers: [{ title: 'Weight', type: 'Observation', fields: ['subject'] }],
    })
  })

  it('gives each field the display its reference keeps once resolved, none where it keeps none', () => {
    // Arrange — a stub to a person keeps the name; a stub to a record that is no person, keyed by identifier, keeps no display
    const person = reviewOfReferenced(
      'Practitioner',
      { name: [{ family: 'Bell', given: ['Bo'] }] },
      'Bo Bell',
      RecordChoice.DontAdd(),
      1
    )
    const clinic = reviewOfReferenced(
      'ServiceRequest',
      {
        status: 'active',
        intent: 'order',
        code: { text: 'Acme referral' },
        subject: { display: 'Someone' },
      },
      'Acme',
      RecordChoice.DontAdd(),
      1
    )

    expect({
      person: referrersIn(person, 'Bo Bell').map(({ fields }) => fields),
      clinic: referrersIn(clinic, 'Acme').map(({ fields }) => fields),
    }).toEqual({
      person: [[{ field: 'subject', display: Option.some('Bo Bell') }]],
      clinic: [[{ field: 'subject', display: Option.none() }]],
    })
  })

  it('counts no referrer by an identifier two records carry, for the record keyed by it or the other', () => {
    // Arrange — Ann carries `bea`, Bea's key identifier, as her second; the weight's focus names `bea`, its other references `bea-chart`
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
      referrersOfBea: shownReferrersOf(review, 'Bea'),
    }).toEqual({
      planCountsForAnn: 0,
      planCountsForBea: 1,
      referrersOfAnn: [],
      referrersOfBea: [{ title: 'Weight', type: 'Observation', fields: ['performer', 'subject'] }],
    })
  })
})

describe('useReferrers', () => {
  it('gives the referrers referrersOf reads, and the same list again while nothing it reads changes', () => {
    const review = asRead()
    const referencedRecords = PlanPageMemo.referencedRecordsOf(
      PlanPageMemo.emptyWithReadAt(READ_AT),
      review.resolution
    )
    const resolved = resolvedOf(review, 'U0')
    const { result, rerender } = renderHook(() => useReferrers(review, referencedRecords, resolved))
    const first = result.current
    rerender()

    expect({ referrers: first, isSameList: result.current === first }).toEqual({
      referrers: referrersIn(review, 'U0'),
      isSameList: true,
    })
  })
})
