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
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from '../../plan.test-helpers.ts'
import { resolvedOf, SYSTEM } from '../record-sheet.test-helpers.ts'
import { changedFieldsOf } from './use-changed-fields.ts'

/**
 * Covers what **Changed fields** reads of a record whose choice merges into
 * an existing record: each field the merge differs on, its two values,
 * whether it is taken or overwritten, and the choice that toggles it; and
 * that it is none for a record that merges into none.
 */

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

describe('changedFieldsOf', () => {
  it('gives each field the merge differs on its two values, whether it is taken or overwritten, and the choice that toggles it', () => {
    const merge = (...fieldsTaken: readonly string[]): RecordChoice.Type =>
      RecordChoice.MergeIntoExistingRecord({
        existing: storedTyra,
        fieldsTaken: HashSet.fromIterable(fieldsTaken),
      })

    const review = reviewOfTyra(merge('birthDate'))
    const changedFields = Option.getOrThrow(changedFieldsOf(review, resolvedOf(review, 'Tyra')))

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
    const review = reviewOfTyra(RecordChoice.SaveAsNewRecord())

    expect(changedFieldsOf(review, resolvedOf(review, 'Tyra'))).toEqual(Option.none())
  })
})
