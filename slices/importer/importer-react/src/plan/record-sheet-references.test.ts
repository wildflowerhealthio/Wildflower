import {
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordReferences,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { generatedBatchOf } from './generated-batch.test-helpers.ts'
import {
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  READ_AT,
  reviewedPlanOf,
} from './plan.test-helpers.ts'
import * as SheetReferences from './record-sheet-references.ts'
import { referencedRecordsOf } from './row-text.ts'

/**
 * Covers what a record's sheet reads of the references between records: the
 * references a record makes, with the record of the import each names; the
 * records that reference a record, by field; and their counts.
 */

/** The generated batch as read: eight prescriptions for Tyra, and three Patients each referenced by a weight. */
const asRead = (): Review => ReviewMachine.startReviewing(generatedBatchOf(8)).review

/** The record of `review` whose copies are titled `title`, resolved. */
const resolvedOf = (review: Review, title: string): Review['resolution'][number] =>
  Option.getOrThrow(Arr.findFirst(review.resolution, ({ entry }) => entry.record.title === title))

/** The key of the record of `review` whose copies are titled `title`. */
const keyOf = (review: Review, title: string): RecordKey.Type =>
  resolvedOf(review, title).entry.record.key

/** The references `review`'s record titled `title` makes, as its sheet reads them. */
const referencesMadeIn = (
  review: Review,
  title: string
): readonly SheetReferences.ReferenceMade[] =>
  SheetReferences.referencesMadeBy(
    SheetReferences.namedRecordKeysOf(review.plan.recordReferences),
    referencedRecordsOf(READ_AT, review.resolution),
    resolvedOf(review, title)
  )

/** The referrers of `review`'s record titled `title`, as its sheet reads them: each one's title, type and fields. */
const referrersIn = (review: Review, title: string): readonly unknown[] =>
  SheetReferences.referrersOf(
    SheetReferences.namedRecordKeysOf(review.plan.recordReferences),
    referencedRecordsOf(READ_AT, review.resolution),
    review,
    keyOf(review, title)
  ).map(({ record, fields }) => ({ title: record.title, type: record.resourceType, fields }))

/** `references` as they read: field, type, display, whether display only, and the title and label of the record named. */
const shownOf = (references: readonly SheetReferences.ReferenceMade[]): readonly unknown[] =>
  references.map(({ path, field, referencedType, display, isDisplayOnly, record }) => ({
    path,
    field,
    referencedType: Option.getOrNull(referencedType),
    display,
    isDisplayOnly,
    record: Option.getOrNull(Option.map(record, ({ title, label }) => ({ title, label }))),
  }))

/** The identifier system the shared-identifier records are keyed by. */
const SYSTEM = 'https://a.example/id'

/**
 * Two Patients and a weight, each saved as new: Ann, keyed by `ann`, also
 * carries `bea`, the identifier Bea is keyed by. The weight names its
 * subject and both of its performers by `bea`.
 */
const reviewOfSharedIdentifier = (): Review => {
  const minter = countingMinter()
  const byBea = { type: 'Patient', identifier: { system: SYSTEM, value: 'bea' } }
  return reviewedPlanOf(
    planOfEntries(
      [
        incomingRecordOf(
          {
            resourceType: 'Patient',
            identifier: [
              { system: SYSTEM, value: 'ann' },
              { system: SYSTEM, value: 'bea' },
            ],
            name: [{ family: 'Ames', given: ['Ann'] }],
          },
          'Ann'
        ),
        incomingRecordOf(
          {
            resourceType: 'Patient',
            identifier: [{ system: SYSTEM, value: 'bea' }],
            name: [{ family: 'Bell', given: ['Bea'] }],
          },
          'Bea'
        ),
        incomingRecordOf(
          {
            resourceType: 'Observation',
            status: 'final',
            code: { text: 'Weight' },
            subject: byBea,
            performer: [byBea, byBea],
          },
          'Weight'
        ),
      ].map((record) =>
        PlanEntry.make(
          MatchedRecord.make(minter, {
            record,
            candidates: [],
            serverRecordUnderDerivedId: Option.none(),
          }),
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
        )
      )
    )
  )
}

describe('SheetReferences.referencesMadeBy', () => {
  it('lists each reference to a record of the import by its field, that record’s type, title and label', () => {
    const references = referencesMadeIn(asRead(), 'Rx 1')

    expect(shownOf(references)).toEqual([
      {
        path: 'subject',
        field: 'subject',
        referencedType: 'Patient',
        display: 'Tyra Banks',
        isDisplayOnly: false,
        record: { title: 'Tyra Banks', label: 'Update' },
      },
      {
        path: 'requester',
        field: 'requester',
        referencedType: 'Practitioner',
        display: 'Bo Bell',
        isDisplayOnly: false,
        record: { title: 'Bo Bell', label: 'Create' },
      },
    ])
  })

  it('lists a reference that names no record of the import by what it shows, with the R4 type it states when it states one, and leaves out one with nothing to show', () => {
    // Arrange — a display alone, a literal to a record outside the import, a typed display, a URL of no resource, and an empty reference
    const weight = incomingRecordOf(
      {
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'Weight' },
        subject: { display: 'Somebody' },
        performer: [
          { reference: 'Practitioner/elsewhere' },
          { type: 'Organization', display: 'A clinic' },
          { reference: 'https://files.example/scans/report' },
        ],
        encounter: {},
      },
      'Weight'
    )
    const review = reviewedPlanOf(
      planOfEntries([
        PlanEntry.make(
          MatchedRecord.make(countingMinter(), {
            record: weight,
            candidates: [],
            serverRecordUnderDerivedId: Option.none(),
          }),
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
        ),
      ])
    )

    const references = referencesMadeIn(review, 'Weight')

    expect(shownOf(references)).toEqual([
      {
        path: 'performer[0]',
        field: 'performer',
        referencedType: 'Practitioner',
        display: 'Practitioner/elsewhere',
        isDisplayOnly: false,
        record: null,
      },
      {
        path: 'performer[1]',
        field: 'performer',
        referencedType: 'Organization',
        display: 'A clinic',
        isDisplayOnly: true,
        record: null,
      },
      {
        path: 'performer[2]',
        field: 'performer',
        referencedType: null,
        display: 'https://files.example/scans/report',
        isDisplayOnly: false,
        record: null,
      },
      {
        path: 'subject',
        field: 'subject',
        referencedType: null,
        display: 'Somebody',
        isDisplayOnly: true,
        record: null,
      },
    ])
  })
})

describe('SheetReferences.referrersOf', () => {
  it('is the records the plan counts as referencing the record, each by the field it does so in', () => {
    expect(referrersIn(asRead(), 'U0')).toEqual([
      { title: 'Weight 0', type: 'Observation', fields: ['subject'] },
    ])
  })

  it('is none for a record the plan counts no referrer of', () => {
    expect(referrersIn(asRead(), 'Rx 1')).toEqual([])
  })

  it('lists a referrer once, with each top-level field it references the record in once, however many references the field holds', () => {
    const review = reviewOfSharedIdentifier()

    expect(referrersIn(review, 'Bea')).toEqual([
      { title: 'Weight', type: 'Observation', fields: ['performer', 'subject'] },
    ])
  })

  it('reads a reference by an identifier two records carry as naming the record the plan names by it', () => {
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
      referrersOfAnn: referrersIn(review, 'Ann'),
      namedByTheWeight: referencesMadeIn(review, 'Weight').map(({ path, record }) => ({
        path,
        record: Option.getOrNull(Option.map(record, ({ title }) => title)),
      })),
    }).toEqual({
      planCountsForAnn: 0,
      planCountsForBea: 1,
      referrersOfAnn: [],
      namedByTheWeight: [
        { path: 'performer[0]', record: 'Bea Bell' },
        { path: 'performer[1]', record: 'Bea Bell' },
        { path: 'subject', record: 'Bea Bell' },
      ],
    })
  })
})

/** The record of `review` titled `titled` as a referrer, referencing in `fields`. */
const referrerOf = (
  review: Review,
  titled: string,
  ...fields: Arr.NonEmptyArray<string>
): SheetReferences.Referrer => ({
  record: {
    key: keyOf(review, titled),
    resourceType: resolvedOf(review, titled).entry.record.resource.resourceType,
    title: titled,
    label: 'Create',
  },
  fields,
})

describe('SheetReferences.countsByFieldOf', () => {
  it('counts the referrers by their type and each field they reference in, in the order each first comes', () => {
    const review = asRead()

    expect({
      counts: SheetReferences.countsByFieldOf([
        referrerOf(review, 'Rx 1', 'subject'),
        referrerOf(review, 'Weight 0', 'subject'),
        referrerOf(review, 'Rx 2', 'subject', 'requester'),
      ]),
      none: SheetReferences.countsByFieldOf([]),
    }).toEqual({
      counts: [
        { resourceType: 'MedicationRequest', field: 'subject', records: 2 },
        { resourceType: 'Observation', field: 'subject', records: 1 },
        { resourceType: 'MedicationRequest', field: 'requester', records: 1 },
      ],
      none: [],
    })
  })
})

describe('SheetReferences.subjectReferrersIn', () => {
  it('counts the referrers that reference the record as their subject', () => {
    const review = asRead()

    expect(
      SheetReferences.subjectReferrersIn([
        referrerOf(review, 'Rx 1', 'subject'),
        referrerOf(review, 'Rx 2', 'requester'),
        referrerOf(review, 'Weight 0', 'performer', 'subject'),
      ])
    ).toBe(2)
  })
})
