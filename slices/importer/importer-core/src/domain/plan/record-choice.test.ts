import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  keyByBatchScopedKey,
  stored,
  storedBrown,
  storedTyra,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as Difference from '../differences/difference.ts'
import * as RecordChoice from './record-choice.ts'

/**
 * Covers what a record choice says of itself: the existing record it merges
 * into, and when two are one; and the three merges a reviewer moves between.
 */

/** Merge into the incoming record under the key given `batchScopedKey`. */
const mergeIntoIncoming = (batchScopedKey: string): RecordChoice.Type =>
  RecordChoice.MergeIntoIncomingRecord({ recordMergedInto: keyByBatchScopedKey(batchScopedKey) })

/** Merge into `existing`, taking `fields`. */
const mergeInto = (existing: typeof storedTyra, ...fields: readonly string[]): RecordChoice.Type =>
  RecordChoice.MergeIntoExistingRecord({ existing, fieldsTaken: HashSet.fromIterable(fields) })

describe('RecordChoice.existingRecordIfMergeIntoExisting', () => {
  it('should give a merge’s existing record, and none for a merge into an incoming record, Save as new and Don’t add', () => {
    // Arrange / Act
    const existing = [
      mergeInto(storedBrown, 'gender'),
      mergeIntoIncoming('lab-tyra'),
      RecordChoice.SaveAsNewRecord(),
      RecordChoice.DontAdd(),
    ].map(RecordChoice.existingRecordIfMergeIntoExisting)

    // Assert
    expect(existing).toEqual([
      Option.some(storedBrown),
      Option.none(),
      Option.none(),
      Option.none(),
    ])
  })
})

describe('RecordChoice.recordKeyIfMergeIntoIncoming and isOfPrevailingRecord', () => {
  it('should give the key a merge into an incoming record names, and hold every other choice one a record that prevails can hold', () => {
    // Arrange
    const choices = [
      mergeIntoIncoming('lab-tyra'),
      mergeInto(storedTyra),
      RecordChoice.SaveAsNewRecord(),
      RecordChoice.DontAdd(),
    ]

    // Act
    const read = choices.map((choice) => ({
      key: RecordChoice.recordKeyIfMergeIntoIncoming(choice),
      isOfPrevailingRecord: RecordChoice.isOfPrevailingRecord(choice),
    }))

    // Assert
    expect(read).toEqual([
      { key: Option.some(keyByBatchScopedKey('lab-tyra')), isOfPrevailingRecord: false },
      { key: Option.none(), isOfPrevailingRecord: true },
      { key: Option.none(), isOfPrevailingRecord: true },
      { key: Option.none(), isOfPrevailingRecord: true },
    ])
  })
})

describe('RecordChoice.mergesIntoSameRecord', () => {
  it('should hold two choices to merge into one record when they name one server record, whatever fields each takes, or one incoming record, or neither merges', () => {
    // Arrange — each choice beside the record it merges into
    const choices: readonly (readonly [RecordChoice.Type, string])[] = [
      [mergeInto(storedTyra), 'Tyra stored'],
      [
        mergeInto(stored({ ...tyraWire('tyra', { gender: 'female' }), id: 'p-1' }), 'gender'),
        'Tyra stored',
      ],
      [mergeInto(storedBrown), 'Dr. Brown stored'],
      [mergeIntoIncoming('lab-tyra'), 'the lab’s Tyra'],
      [mergeIntoIncoming('lab-tyra'), 'the lab’s Tyra'],
      [mergeIntoIncoming('rx-tyra'), 'the pharmacy’s Tyra'],
      [RecordChoice.SaveAsNewRecord(), 'none'],
      [RecordChoice.DontAdd(), 'none'],
    ]

    // Act
    const same = choices.map(([left]) =>
      choices.map(([right]) => RecordChoice.mergesIntoSameRecord(left, right))
    )

    // Assert
    expect(same).toEqual(
      choices.map(([, leftInto]) => choices.map(([, rightInto]) => leftInto === rightInto))
    )
  })
})

describe('RecordChoice.equivalence', () => {
  it('should hold two merges into an existing record one when they name one server record by literal reference and take the same fields', () => {
    // Arrange
    const tyraAsReadAgain = stored({ ...tyraWire('tyra', { gender: 'female' }), id: 'p-1' })

    // Act
    const equivalent = RecordChoice.equivalence(
      mergeInto(storedTyra, 'gender', 'birthDate'),
      mergeInto(tyraAsReadAgain, 'birthDate', 'gender')
    )

    // Assert
    expect(equivalent).toBe(true)
  })

  it('should hold two merges into an existing record apart when their server records or their fields differ', () => {
    // Arrange
    const tyraTakingGender = mergeInto(storedTyra, 'gender')

    // Act / Assert
    expect([
      RecordChoice.equivalence(tyraTakingGender, mergeInto(storedBrown, 'gender')),
      RecordChoice.equivalence(tyraTakingGender, mergeInto(storedTyra)),
    ]).toEqual([false, false])
  })

  it('should hold two merges into an incoming record one when they name the record under one key', () => {
    // Arrange / Act
    const equivalent = [
      RecordChoice.equivalence(mergeIntoIncoming('lab-tyra'), mergeIntoIncoming('lab-tyra')),
      RecordChoice.equivalence(mergeIntoIncoming('lab-tyra'), mergeIntoIncoming('rx-tyra')),
      RecordChoice.equivalence(mergeIntoIncoming('lab-tyra'), RecordChoice.SaveAsNewRecord()),
      RecordChoice.equivalence(mergeIntoIncoming('lab-tyra'), mergeInto(storedTyra)),
    ]

    // Assert
    expect(equivalent).toEqual([true, false, false, false])
  })

  it('should hold two choices of any other kind one by their kind alone', () => {
    // Arrange / Act
    const equivalent = [
      RecordChoice.equivalence(RecordChoice.SaveAsNewRecord(), RecordChoice.SaveAsNewRecord()),
      RecordChoice.equivalence(RecordChoice.DontAdd(), RecordChoice.DontAdd()),
      RecordChoice.equivalence(RecordChoice.SaveAsNewRecord(), RecordChoice.DontAdd()),
      RecordChoice.equivalence(RecordChoice.DontAdd(), mergeInto(storedTyra)),
    ]

    // Assert
    expect(equivalent).toEqual([true, true, false, false])
  })
})

/** A difference on one of a Patient's fields, filling a gap or overwriting a value. */
const differenceArbitrary: fc.Arbitrary<Difference.Type> = fc
  .record({
    field: fc.constantFrom('gender', 'birthDate', 'name', 'telecom', 'address'),
    fillsGap: fc.boolean(),
  })
  .map(({ field, fillsGap }) =>
    fillsGap ? Difference.FillsGap({ field }) : Difference.Overwrites({ field })
  )

/** A merge's server record and the fields it takes, sorted, for a whole-value assertion. */
const mergeSummaryOf = (choice: RecordChoice.Type): unknown =>
  RecordChoice.is('MergeIntoExistingRecord')(choice)
    ? { existing: choice.existing, fieldsTaken: [...HashSet.values(choice.fieldsTaken)].toSorted() }
    : choice._tag

/** The fields of `differences`, sorted. */
const sortedFieldsOf = (differences: readonly Difference.Type[]): readonly string[] =>
  differences.map(({ field }) => field).toSorted()

describe('RecordChoice.mergeFillingGaps, mergeTakingEveryField and mergeTakingNoField', () => {
  it('should merge into the existing record taking exactly the gap-filling fields, every differing field, or none', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(differenceArbitrary, { selector: ({ field }) => field }),
        (differences) => {
          // Arrange
          const gapFilling = differences.filter(Difference.is('FillsGap'))

          // Act
          const merges = [
            RecordChoice.mergeFillingGaps(storedTyra, differences),
            RecordChoice.mergeTakingEveryField(storedTyra, differences),
            RecordChoice.mergeTakingNoField(storedTyra),
          ].map(mergeSummaryOf)

          // Assert
          expect(merges).toEqual([
            { existing: storedTyra, fieldsTaken: sortedFieldsOf(gapFilling) },
            { existing: storedTyra, fieldsTaken: sortedFieldsOf(differences) },
            { existing: storedTyra, fieldsTaken: [] },
          ])
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should take no field from no gap-filling difference, no difference, or by itself', () => {
    // Arrange / Act
    const merges = [
      RecordChoice.mergeFillingGaps(storedTyra, [Difference.Overwrites({ field: 'gender' })]),
      RecordChoice.mergeTakingEveryField(storedTyra, []),
      RecordChoice.mergeTakingNoField(storedTyra),
    ].map(mergeSummaryOf)

    // Assert
    expect(merges).toEqual(
      Array.from({ length: 3 }, () => ({ existing: storedTyra, fieldsTaken: [] }))
    )
  })
})
