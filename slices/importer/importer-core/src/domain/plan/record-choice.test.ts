import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  drBrown,
  stored,
  storedBrown,
  storedTyra,
  tyraA,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as Difference from '../differences/difference.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as RecordChoice from './record-choice.ts'

/**
 * Covers what a record choice says of itself: the existing record it merges
 * or the incoming one it merges into, and when two are one; and the merge that fills gaps.
 */

/** Merge into `existing`, taking `fields`. */
const mergeInto = (existing: typeof storedTyra, ...fields: readonly string[]): RecordChoice.Type =>
  RecordChoice.MergeIntoExistingRecord({ existing, fieldsTaken: HashSet.fromIterable(fields) })

describe('RecordChoice.existingIfMerge', () => {
  it('should give a merge’s existing record, and none for Save as new and Don’t add', () => {
    // Arrange / Act
    const existing = [
      mergeInto(storedBrown, 'gender'),
      RecordChoice.SaveAsNewRecord(),
      RecordChoice.DontAdd(),
    ].map(RecordChoice.existingIfMerge)

    // Assert
    expect(existing).toEqual([Option.some(storedBrown), Option.none(), Option.none()])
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

describe('RecordChoice.mergeFillingGaps and fieldsOf', () => {
  it('should merge into the existing record taking exactly the gap-filling fields, and give every differing field', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(differenceArbitrary, { selector: ({ field }) => field }),
        (differences) => {
          // Arrange
          const gapFilling = differences.filter(Difference.is('FillsGap'))

          // Act
          const merge = RecordChoice.mergeFillingGaps(storedTyra, differences)
          const fields = RecordChoice.fieldsOf(differences)

          // Assert
          expect({
            merge: mergeSummaryOf(merge),
            fields: HashSet.toValues(fields).toSorted(),
          }).toEqual({
            merge: { existing: storedTyra, fieldsTaken: sortedFieldsOf(gapFilling) },
            fields: sortedFieldsOf(differences),
          })
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('RecordChoice, a merge into an incoming record', () => {
  const intoTyra = RecordChoice.MergeIntoIncomingRecord({
    into: RecordKeyed.keyOf(tyraA),
    fieldsTaken: HashSet.make('gender'),
  })

  it('should name the incoming record’s key and no existing record', () => {
    // Act
    const named = {
      isMerge: RecordChoice.isMerge(intoTyra),
      existing: RecordChoice.existingIfMerge(intoTyra),
      incomingKey: RecordChoice.incomingKeyIfMerge(intoTyra),
      incomingKeyOfMergeIntoExisting: RecordChoice.incomingKeyIfMerge(mergeInto(storedTyra)),
    }

    // Assert
    expect(named).toEqual({
      isMerge: true,
      existing: Option.none(),
      incomingKey: Option.some(RecordKeyed.keyOf(tyraA)),
      incomingKeyOfMergeIntoExisting: Option.none(),
    })
  })

  it('should go into the same record as one under an equal key alone, and be one with it when it takes the same fields too', () => {
    // Arrange
    const intoTyraTakingNothing = RecordChoice.MergeIntoIncomingRecord({
      into: RecordKeyed.keyOf(tyraA),
      fieldsTaken: HashSet.empty(),
    })
    const intoDrBrown = RecordChoice.MergeIntoIncomingRecord({
      into: RecordKeyed.keyOf(drBrown),
      fieldsTaken: HashSet.make('gender'),
    })
    const others = [
      RecordChoice.MergeIntoIncomingRecord({
        into: RecordKeyed.keyOf(tyraA),
        fieldsTaken: HashSet.make('gender'),
      }),
      intoTyraTakingNothing,
      intoDrBrown,
      mergeInto(storedTyra, 'gender'),
    ]

    // Act
    const compared = others.map((other) => ({
      isSameRecord:
        RecordChoice.isMerge(other) && RecordChoice.mergesIntoSameRecord(intoTyra, other),
      isOne: RecordChoice.equivalence(intoTyra, other),
    }))

    // Assert
    expect(compared).toEqual([
      { isSameRecord: true, isOne: true },
      { isSameRecord: true, isOne: false },
      { isSameRecord: false, isOne: false },
      { isSameRecord: false, isOne: false },
    ])
  })
})
