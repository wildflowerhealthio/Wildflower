import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, HashSet, Option, Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import * as KeptRecordWrites from '../7-resolve/kept-record-writes.ts'
import * as ReferenceTable from '../7-resolve/reference-table.ts'
import {
  copyOf,
  detached,
  plannedOf,
  stored,
  storedTyra,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import * as Suggestion from '../plan/suggestion.ts'
import * as KeptRecords from './kept-records.ts'

/**
 * Covers the kept records of an import: built whole from the records'
 * choices, in merge order whatever order the records come in, and one
 * record's choice at a time.
 */

/** A record of `copy` alone, bringing its resource as reviewed, with `choice` suggested for it. */
const mergingRecordOf = (
  copy: PlacedResource.Type,
  choice: Option.Option<RecordChoice.Type>
): KeptRecords.MergingRecord =>
  KeptRecords.asReviewed(plannedOf([copy], Suggestion.make(choice, Suggestion.NoMatch())))

/** A copy of Tyra keyed by `value`, stating `gender`. */
const tyraStating = (
  value: string,
  gender: string,
  overrides: Partial<PlacedResource.Type> = {}
): PlacedResource.Type => copyOf(detached(tyraWire(value, { gender })), value, 'a.har', overrides)

const takingGender = Option.some(
  RecordChoice.MergeIntoExistingRecord({
    existing: storedTyra,
    fieldsTaken: HashSet.make('gender'),
  })
)

/** A reference table landing nothing, so no reference gains a link. */
const NO_LINKS = ReferenceTable.make({
  logicalReferences: [],
  provisionalLiterals: [],
  sourceUrls: [],
})

/** `map`'s entries as a record by stored literal, so two maps holding the same entries compare equal. */
const byStoredLiteral = <V>(map: HashMap.HashMap<string, V>): Record.ReadonlyRecord<string, V> =>
  Record.fromEntries(HashMap.toEntries(map))

const genderOf = (resource: FhirResourceWithId): unknown =>
  resource.resourceType === 'Patient' ? resource.gender : null

describe('KeptRecords.fromRecordChoices', () => {
  it('should make each choice that merges into a server record a merge into it, in order, and none for any other choice', () => {
    // Arrange
    const mergingRecords = [
      mergingRecordOf(tyraStating('tyra', 'male'), takingGender),
      mergingRecordOf(tyraStating('x', 'other'), Option.some(RecordChoice.SaveAsNewRecord())),
      mergingRecordOf(tyraStating('y', 'other'), Option.none()),
      mergingRecordOf(tyraStating('tyra-again', 'female'), takingGender),
    ]

    // Act
    const keptRecords = KeptRecords.fromRecordChoices(mergingRecords)

    // Assert
    expect({
      kept: Arr.fromIterable(HashMap.keys(keptRecords)),
      gender: genderOf(KeptRecords.asMergedIn(keptRecords, storedTyra)),
      written: Option.map(
        KeptRecordWrites.writeFor(KeptRecordWrites.writesOf(NO_LINKS, keptRecords), storedTyra),
        literalReferenceOf
      ),
      untouched: KeptRecords.asMergedIn(keptRecords, stored({ ...tyraWire('tyra'), id: 'p-2' })).id,
    }).toEqual({
      kept: ['Patient/p-1'],
      gender: 'female',
      written: Option.some('Patient/p-1'),
      untouched: 'p-2',
    })
  })

  it('should merge a decoded record before a placeholder, whatever order they come in', () => {
    // Arrange
    const placeholder = mergingRecordOf(
      tyraStating('tyra-placeholder', 'male', { isPlaceholder: true }),
      takingGender
    )
    const decoded = mergingRecordOf(tyraStating('tyra', 'female'), takingGender)

    // Act
    const keptRecords = KeptRecords.fromRecordChoices([placeholder, decoded])

    // Assert
    expect(genderOf(KeptRecords.asMergedIn(keptRecords, storedTyra))).toBe('male')
  })
})

describe('KeptRecords.withRecordChoice', () => {
  it('should make a record’s merge after the merges already made, and leave the kept records as they are for a record that merges nothing', () => {
    // Arrange
    const first = mergingRecordOf(tyraStating('tyra', 'male'), takingGender)
    const notMerging = mergingRecordOf(
      tyraStating('x', 'other'),
      Option.some(RecordChoice.DontAdd())
    )
    const second = mergingRecordOf(tyraStating('tyra-again', 'female'), takingGender)

    // Act
    const afterFirst = KeptRecords.withRecordChoice(KeptRecords.empty, first)
    const afterNotMerging = KeptRecords.withRecordChoice(afterFirst, notMerging)
    const afterSecond = KeptRecords.withRecordChoice(afterNotMerging, second)

    // Assert
    expect({
      afterFirst: genderOf(KeptRecords.asMergedIn(afterFirst, storedTyra)),
      unchanged: afterNotMerging === afterFirst,
      afterSecond: genderOf(KeptRecords.asMergedIn(afterSecond, storedTyra)),
      sameAsBuiltWhole: byStoredLiteral(afterSecond),
    }).toEqual({
      afterFirst: 'male',
      unchanged: true,
      afterSecond: 'female',
      sameAsBuiltWhole: byStoredLiteral(KeptRecords.fromRecordChoices([first, notMerging, second])),
    })
  })
})
