import {
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Equal, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  READ_AT,
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import { DONT_ADD_LABEL, SAVE_AS_NEW_LABEL } from '../wording/plan-text.ts'
import { referencedRecordsOf } from '../wording/row-text.ts'
import * as RecordSheetSections from './record-sheet-sections.ts'

/**
 * Covers what a record's sheet reads for its sections that show what they
 * are given: each changed field and what taking it does, and which
 * referrers Referencing records lists, how many more there are, and when it
 * warns of a subject with no linked Patient record; and when Referenced
 * by, References and the record's literal are shown.
 */

/** The sections of the sheet of `review`'s record titled `title`. */
const sectionsOf = (review: Review, title: string): RecordSheetSections.Type =>
  RecordSheetSections.of(
    review,
    referencedRecordsOf(READ_AT, review.resolution),
    Option.getOrThrow(Arr.findFirst(review.resolution, ({ entry }) => entry.record.title === title))
  )

/** The identifier system the test's records are keyed by. */
const SYSTEM = 'https://a.example/id'

/** Tyra's Patient, giving her a gender. */
const tyra = incomingRecordOf(
  tyraWire({ identifier: [{ system: SYSTEM, value: 'tyra' }], gender: 'female' }),
  'Tyra'
)

/** A stored Tyra born on another day, with no gender. */
const storedTyra = storedOf({
  ...tyraWire({ identifier: [{ system: SYSTEM, value: 'tyra' }], birthDate: '1991-03-04' }),
  id: 's-1',
})

/** The review of Tyra alone, found by identifier as {@link storedTyra}, her choice `choice`. */
const reviewOfTyra = (choice: RecordChoice.Type): Review =>
  reviewedPlanOf(
    planOfEntries([
      PlanEntry.make(
        MatchedRecord.make(countingMinter(), {
          record: tyra,
          candidates: [{ resource: storedTyra, grade: 'certain', by: 'identifier' }],
          serverRecordUnderDerivedId: Option.none(),
        }),
        Suggestion.make(Option.some(choice), Suggestion.OneIdentifierMatch())
      ),
    ])
  )

describe('RecordSheetSections.of changed fields', () => {
  it('gives each field the merge differs on its two values, whether it is taken or overwritten, and the choice that toggles it', () => {
    const merge = (...fieldsTaken: readonly string[]): RecordChoice.Type =>
      RecordChoice.MergeIntoExistingRecord({
        existing: storedTyra,
        fieldsTaken: HashSet.fromIterable(fieldsTaken),
      })

    const changedFields = Option.getOrThrow(
      sectionsOf(reviewOfTyra(merge('birthDate')), 'Tyra').changedFields
    )

    expect({
      takenShare: changedFields.takenShare,
      fields: changedFields.fields.map(
        ({ field, existing, incoming, isMonospaced, isTaken, isOverwritten }) => ({
          field,
          existing: Option.getOrNull(Option.map(existing, ({ text }) => text)),
          incoming: Option.getOrNull(Option.map(incoming, ({ text }) => text)),
          isMonospaced,
          isTaken,
          isOverwritten,
        })
      ),
      toggledAsExpected: Arr.zipWith(
        changedFields.fields.map(({ toggled }) => toggled),
        [merge(), merge('birthDate', 'gender')],
        Equal.equals
      ),
    }).toEqual({
      takenShare: { share: 'Some', taken: 1, differing: 2 },
      fields: [
        {
          field: 'birthDate',
          existing: '1991-03-04',
          incoming: '1990-01-02',
          isMonospaced: false,
          isTaken: true,
          isOverwritten: true,
        },
        {
          field: 'gender',
          existing: null,
          incoming: 'female',
          isMonospaced: false,
          isTaken: false,
          isOverwritten: false,
        },
      ],
      toggledAsExpected: [true, true],
    })
  })

  it('is none for a record that merges into no existing record', () => {
    expect(sectionsOf(reviewOfTyra(RecordChoice.SaveAsNewRecord()), 'Tyra').changedFields).toEqual(
      Option.none()
    )
  })
})

/** A weight observation titled `title`, its subject `subject`. */
const weightOf = (title: string, subject: object): PlanEntry.Type =>
  PlanEntry.make(
    MatchedRecord.make(countingMinter(), {
      record: incomingRecordOf(
        { resourceType: 'Observation', status: 'final', code: { text: title }, subject },
        title
      ),
      candidates: [],
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/**
 * The review of a `resourceType` of the wire `fields` titled `title`, its
 * choice `choice`, and `weights` weights naming it as their subject by its
 * identifier.
 */
const reviewOfReferenced = (
  resourceType: string,
  fields: object,
  title: string,
  choice: RecordChoice.Type,
  weights: number
): Review => {
  const byIdentifier = { type: resourceType, identifier: { system: SYSTEM, value: 'referenced' } }
  return reviewedPlanOf(
    planOfEntries([
      PlanEntry.make(
        MatchedRecord.make(countingMinter(), {
          record: incomingRecordOf(
            { ...fields, resourceType, identifier: [{ system: SYSTEM, value: 'referenced' }] },
            title
          ),
          candidates: [],
          serverRecordUnderDerivedId: Option.none(),
        }),
        Suggestion.make(Option.some(choice), Suggestion.NoMatch())
      ),
      ...Arr.makeBy(weights, (index) => weightOf(`Weight ${String(index)}`, byIdentifier)),
    ])
  )
}

/** What Referencing records reads of `review`'s record titled `title`: the warning, the titles it lists, and how many more. */
const referencingRecordsOf = (review: Review, title: string): unknown =>
  Option.getOrNull(
    Option.map(
      sectionsOf(review, title).referencingRecords,
      ({ withoutLinkedPatient, listed, more }) => ({
        withoutLinkedPatient: Option.getOrNull(withoutLinkedPatient),
        listed: listed.map(({ record }) => record.title),
        more: Option.getOrNull(more),
      })
    )
  )

describe('RecordSheetSections.of referencing records', () => {
  it('lists the first three referrers of a Patient not added, counts the rest, and warns of each subject left with no linked Patient record', () => {
    const review = reviewOfReferenced('Patient', tyraWire(), 'Tyra', RecordChoice.DontAdd(), 5)

    expect(referencingRecordsOf(review, 'Tyra')).toEqual({
      withoutLinkedPatient: 5,
      listed: ['Weight 0', 'Weight 1', 'Weight 2'],
      more: 2,
    })
  })

  it('counts no more and warns of nothing for a record that is no Patient, with as many referrers as it lists', () => {
    const review = reviewOfReferenced(
      'Practitioner',
      { name: [{ family: 'Bell', given: ['Bo'] }] },
      'Dr Bell',
      RecordChoice.DontAdd(),
      3
    )

    expect(referencingRecordsOf(review, 'Dr Bell')).toEqual({
      withoutLinkedPatient: null,
      listed: ['Weight 0', 'Weight 1', 'Weight 2'],
      more: null,
    })
  })

  it('is none while the record is added', () => {
    const review = reviewOfReferenced(
      'Patient',
      tyraWire(),
      'Tyra',
      RecordChoice.SaveAsNewRecord(),
      2
    )

    expect(referencingRecordsOf(review, 'Tyra')).toBeNull()
  })
})

/** Whether `review`'s record titled `title` shows Referenced by, what its References read, and its literal. */
const shownOf = (review: Review, title: string): unknown => {
  const { referencedBy, referencesMade, literalReference } = sectionsOf(review, title)
  return {
    referencedBy: Option.getOrNull(referencedBy),
    referencesMade: Option.getOrNull(
      Option.map(referencesMade, (references) =>
        references.map(({ field, display, state }) => ({
          field,
          display,
          state: Option.getOrNull(state),
        }))
      )
    ),
    literalReference: Option.isSome(literalReference),
  }
}

describe('RecordSheetSections.of referenced by, references and the literal', () => {
  it('shows each while it has something to show: what references the record, the references it makes, and its literal while it is added', () => {
    const added = reviewOfReferenced(
      'Patient',
      tyraWire(),
      'Tyra',
      RecordChoice.SaveAsNewRecord(),
      2
    )
    const notAdded = reviewOfReferenced('Patient', tyraWire(), 'Tyra', RecordChoice.DontAdd(), 1)

    expect([
      shownOf(added, 'Tyra'),
      shownOf(added, 'Weight 0'),
      shownOf(notAdded, 'Weight 0'),
    ]).toEqual([
      {
        referencedBy: [{ resourceType: 'Observation', field: 'subject', records: 2 }],
        referencesMade: null,
        literalReference: true,
      },
      {
        referencedBy: null,
        referencesMade: [{ field: 'subject', display: 'Tyra Banks', state: SAVE_AS_NEW_LABEL }],
        literalReference: true,
      },
      {
        referencedBy: null,
        referencesMade: [{ field: 'subject', display: 'Tyra Banks', state: DONT_ADD_LABEL }],
        literalReference: true,
      },
    ])
  })

  it('has no literal for a record not added', () => {
    const notAdded = reviewOfReferenced('Patient', tyraWire(), 'Tyra', RecordChoice.DontAdd(), 1)

    expect(sectionsOf(notAdded, 'Tyra').literalReference).toEqual(Option.none())
  })
})
