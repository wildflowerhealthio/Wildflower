import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { storedBrown, storedTyra } from '../../testing/import-plan.test-helpers.ts'
import * as EditStart from './edit-start.ts'
import * as RecordChoice from './record-choice.ts'

/**
 * Covers where an edit starts by a record's choice, and which choices it
 * starts at the same place for.
 */

describe('EditStart', () => {
  it('should start an edit from a merge’s result, and from the record’s own resource with no choice, Save as new or Don’t add', () => {
    // Arrange
    const merge = RecordChoice.MergeIntoExistingRecord({
      existing: storedBrown,
      fieldsTaken: HashSet.empty(),
    })

    // Act
    const starts = [
      Option.none(),
      Option.some(RecordChoice.SaveAsNewRecord()),
      Option.some(RecordChoice.DontAdd()),
      Option.some(merge),
    ].map(EditStart.ofChoice)

    // Assert
    expect(starts).toEqual([
      EditStart.OwnResource(),
      EditStart.OwnResource(),
      EditStart.OwnResource(),
      EditStart.MergedResult({ merge }),
    ])
  })

  it('should hold two starts as one when both are the record’s own resource, or both merge into one existing record whatever fields each takes', () => {
    // Arrange — each choice beside the place its edit starts
    const choices: readonly (readonly [Option.Option<RecordChoice.Type>, string])[] = [
      [Option.none(), 'own resource'],
      [Option.some(RecordChoice.SaveAsNewRecord()), 'own resource'],
      [Option.some(RecordChoice.DontAdd()), 'own resource'],
      [Option.some(RecordChoice.mergeTakingNoField(storedBrown)), 'Dr. Brown merged'],
      [
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: storedBrown,
            fieldsTaken: HashSet.make('gender'),
          })
        ),
        'Dr. Brown merged',
      ],
      [Option.some(RecordChoice.mergeTakingNoField(storedTyra)), 'Tyra merged'],
    ]

    // Act
    const sameStarts = choices.map(([left]) =>
      choices.map(([right]) =>
        EditStart.equivalence(EditStart.ofChoice(left), EditStart.ofChoice(right))
      )
    )

    // Assert
    expect(sameStarts).toEqual(
      choices.map(([, leftPlace]) => choices.map(([, rightPlace]) => leftPlace === rightPlace))
    )
  })
})
