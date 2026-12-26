import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  PlanEntry,
  RecordChoice,
  type RecordKey,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { recordWithCandidatesGraded } from '@wildflowerhealthio/importer-core/testing'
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
import { keyOf, resolvedOf, SYSTEM } from '../record-sheet.test-helpers.ts'
import { chosenContributionOf } from './use-chosen-contribution.ts'

/**
 * Covers what **Changed fields** reads of a record whose choice merges into
 * an existing record: each field the merge differs on, its two values,
 * whether it is taken or overwritten, and the choice that toggles it; once
 * edited, each field the edit writes and each it removes; and that it is
 * none for a record that merges into none, or whose edit differs on nothing.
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
        recordWithCandidatesGraded(countingMinter(), {
          record: tyra,
          searchResult: ResourceMatch.ExactMatches({ resources: [storedTyra] }),
          serverRecordUnderDerivedId: Option.none(),
        }),
        Suggestion.make(
          Option.some(choice),
          Suggestion.MatchCertain({ differences: [], identifiersAdded: [] })
        )
      ),
    ])
  )

/** `review` with the record under `key` edited to `edit`, as the Review machine makes it. */
const reviewWithEdit = (review: Review, key: RecordKey.Type, edit: FhirResource): Review => {
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    event: ReviewMachine.Event.RecordEditSet({ key, edit: Option.some(edit) }),
  })
  if (outcome._tag !== 'Continues') throw new Error('The edit changed nothing')
  return outcome.destination.review
}

describe('chosenContributionOf', () => {
  it('gives each field the merge differs on its two values, whether it is taken or overwritten, and the choice reversing its take', () => {
    const merge = (...fieldsTaken: readonly string[]): RecordChoice.Type =>
      RecordChoice.MergeIntoExistingRecord({
        existing: storedTyra,
        fieldsTaken: HashSet.fromIterable(fieldsTaken),
      })

    const review = reviewOfTyra(merge('birthDate'))
    const contribution = Option.getOrThrow(chosenContributionOf(review, resolvedOf(review, 'Tyra')))
    if (contribution._tag !== 'TakenFields') throw new Error('Expected the fields taken')

    expect({
      takenShare: contribution.takenShare,
      fields: contribution.fields.map(
        ({ field, existing, incoming, isMonospaced, isTaken, isOverwritten }) => ({
          field,
          existing: Option.getOrNull(Option.map(existing, ({ text }) => text)),
          incoming: Option.getOrNull(Option.map(incoming, ({ text }) => text)),
          isMonospaced,
          isTaken,
          isOverwritten,
        })
      ),
      choiceReversingTakeAsExpected: Arr.zipWith(
        contribution.fields.map(({ choiceReversingTake }) => choiceReversingTake),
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
      choiceReversingTakeAsExpected: [true, true],
    })
  })

  /** An edited merge's contribution as it reads: each field, its kind and its values' texts. */
  const rewriteShownOf = (review: Review): unknown =>
    Option.map(chosenContributionOf(review, resolvedOf(review, 'Tyra')), (contribution) => ({
      tag: contribution._tag,
      fields:
        contribution._tag === 'Rewrite'
          ? contribution.fields.map((editedField) =>
              editedField._tag === 'Written'
                ? {
                    kind: editedField._tag,
                    field: editedField.field,
                    existing: Option.getOrNull(
                      Option.map(editedField.existing, ({ text }) => text)
                    ),
                    incoming: Option.getOrNull(
                      Option.map(editedField.incoming, ({ text }) => text)
                    ),
                    isTaken: editedField.isTaken,
                    isOverwritten: editedField.isOverwritten,
                  }
                : {
                    kind: editedField._tag,
                    field: editedField.field,
                    existing: editedField.existing.text,
                  }
            )
          : [],
    }))

  /** The review of Tyra merging into {@link storedTyra} taking her birth date, edited to the wire `fields` over the stored Tyra's id. */
  const reviewOfTyraEditedTo = (fields: object): Review => {
    const merge = RecordChoice.MergeIntoExistingRecord({
      existing: storedTyra,
      fieldsTaken: HashSet.make('birthDate'),
    })
    return reviewWithEdit(
      reviewOfTyra(merge),
      keyOf(reviewOfTyra(merge), 'Tyra'),
      storedOf({ ...fields, id: 's-1' })
    )
  }

  it('gives an edited merge each field its edit writes another value for, the edit’s value the one written, then each field it removes, and nothing to take', () => {
    const review = reviewOfTyraEditedTo({
      resourceType: 'Patient',
      identifier: [{ system: SYSTEM, value: 'tyra' }],
      name: [{ family: 'Banks', given: ['Tyra'] }],
      gender: 'other',
    })

    expect(rewriteShownOf(review)).toEqual(
      Option.some({
        tag: 'Rewrite',
        fields: [
          {
            kind: 'Written',
            field: 'gender',
            existing: null,
            incoming: 'other',
            isTaken: true,
            isOverwritten: false,
          },
          { kind: 'Removed', field: 'birthDate', existing: '1991-03-04' },
        ],
      })
    )
  })

  it('gives an edited merge whose edit only removes a field that field alone', () => {
    const review = reviewOfTyraEditedTo({
      resourceType: 'Patient',
      identifier: [{ system: SYSTEM, value: 'tyra' }],
      name: [{ family: 'Banks', given: ['Tyra'] }],
    })

    expect(rewriteShownOf(review)).toEqual(
      Option.some({
        tag: 'Rewrite',
        fields: [{ kind: 'Removed', field: 'birthDate', existing: '1991-03-04' }],
      })
    )
  })

  it('is none for an edited merge whose edit says what the existing record says', () => {
    const review = reviewOfTyraEditedTo({
      ...tyraWire({ identifier: [{ system: SYSTEM, value: 'tyra' }], birthDate: '1991-03-04' }),
      telecom: [],
    })

    expect(chosenContributionOf(review, resolvedOf(review, 'Tyra'))).toEqual(Option.none())
  })

  it('is none for a record that merges into no existing record', () => {
    const review = reviewOfTyra(RecordChoice.SaveAsNewRecord())

    expect(chosenContributionOf(review, resolvedOf(review, 'Tyra'))).toEqual(Option.none())
  })
})
