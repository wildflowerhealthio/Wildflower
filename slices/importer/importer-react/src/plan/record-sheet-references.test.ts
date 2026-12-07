import {
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  type RecordKey,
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

describe('SheetReferences.referencesMadeBy', () => {
  it('lists each reference to a record of the import by its field, that record’s type, title and label', () => {
    const review = asRead()
    const referencedRecords = referencedRecordsOf(READ_AT, review.resolution)

    const references = SheetReferences.referencesMadeBy(
      referencedRecords,
      resolvedOf(review, 'Rx 1')
    )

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

  it('lists a reference that names no record of the import by what it shows, with the type it states, and leaves out one with nothing to show', () => {
    // Arrange — a display alone, a literal to a record outside the import, a typed display, and an empty reference
    const weight = incomingRecordOf(
      {
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'Weight' },
        subject: { display: 'Somebody' },
        performer: [
          { reference: 'Practitioner/elsewhere' },
          { type: 'Organization', display: 'A clinic' },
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

    const references = SheetReferences.referencesMadeBy(
      referencedRecordsOf(READ_AT, review.resolution),
      resolvedOf(review, 'Weight')
    )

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
    const review = asRead()
    const referencedRecords = referencedRecordsOf(READ_AT, review.resolution)

    const referrers = SheetReferences.referrersOf(referencedRecords, review, keyOf(review, 'U0'))

    expect(
      referrers.map(({ record, field }) => ({
        title: record.title,
        type: record.resourceType,
        field,
      }))
    ).toEqual([{ title: 'Weight 0', type: 'Observation', field: 'subject' }])
  })

  it('is none for a record the plan counts no referrer of', () => {
    const review = asRead()

    expect(
      SheetReferences.referrersOf(
        referencedRecordsOf(READ_AT, review.resolution),
        review,
        keyOf(review, 'Rx 1')
      )
    ).toEqual([])
  })
})

/** A referrer of `resourceType` titled `title`, referencing in `field`. */
const referrerOf = (review: Review, titled: string, field: string): SheetReferences.Referrer => ({
  record: {
    key: keyOf(review, titled),
    resourceType: resolvedOf(review, titled).entry.record.resource.resourceType,
    title: titled,
    label: 'Create',
  },
  field,
})

describe('SheetReferences.countsByFieldOf', () => {
  it('counts the referrers by their type and field, in the order each first comes', () => {
    const review = asRead()

    expect({
      counts: SheetReferences.countsByFieldOf([
        referrerOf(review, 'Rx 1', 'subject'),
        referrerOf(review, 'Weight 0', 'subject'),
        referrerOf(review, 'Rx 2', 'subject'),
        referrerOf(review, 'Rx 2', 'requester'),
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
        referrerOf(review, 'Weight 0', 'subject'),
      ])
    ).toBe(2)
  })
})
