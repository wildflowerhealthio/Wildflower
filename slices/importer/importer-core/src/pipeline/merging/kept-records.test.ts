import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import * as Suggestion from '../6-suggest/suggestion.ts'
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
import * as KeptRecords from './kept-records.ts'

/**
 * Covers the kept records of an import: built whole from the records'
 * choices, in merge order whatever order the records come in, and one
 * record's choice at a time.
 */

/** A record of `copy` alone, bringing its resource as reviewed, with `choice` suggested for it. */
const incomingOf = (
  copy: PlacedResource.Type,
  choice: Option.Option<RecordChoice.Type>
): KeptRecords.PlannedIncoming =>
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

const genderOf = (resource: FhirResourceWithId): unknown =>
  resource.resourceType === 'Patient' ? resource.gender : null

describe('KeptRecords.fromRecordChoices', () => {
  it('should make each choice that merges into a stored record a merge into it, in order, and none for any other choice', () => {
    // Arrange
    const plannedIncomings = [
      incomingOf(tyraStating('tyra', 'male'), takingGender),
      incomingOf(tyraStating('x', 'other'), Option.some(RecordChoice.SaveAsNewRecord())),
      incomingOf(tyraStating('y', 'other'), Option.none()),
      incomingOf(tyraStating('tyra-again', 'female'), takingGender),
    ]

    // Act
    const keptRecords = KeptRecords.fromRecordChoices(plannedIncomings)

    // Assert
    expect({
      kept: Object.keys(keptRecords),
      gender: genderOf(KeptRecords.asMergedIn(keptRecords, storedTyra)),
      written: Option.map(
        KeptRecords.writeFor(KeptRecords.writesOf(NO_LINKS, keptRecords), storedTyra),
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
    const placeholder = incomingOf(
      tyraStating('tyra-placeholder', 'male', { isPlaceholder: true }),
      takingGender
    )
    const decoded = incomingOf(tyraStating('tyra', 'female'), takingGender)

    // Act
    const keptRecords = KeptRecords.fromRecordChoices([placeholder, decoded])

    // Assert
    expect(genderOf(KeptRecords.asMergedIn(keptRecords, storedTyra))).toBe('male')
  })
})

describe('KeptRecords.withRecordChoice', () => {
  it('should make a record’s merge after the merges already made, and leave the kept records as they are for a record that merges nothing', () => {
    // Arrange
    const first = incomingOf(tyraStating('tyra', 'male'), takingGender)
    const notMerging = incomingOf(tyraStating('x', 'other'), Option.some(RecordChoice.DontAdd()))
    const second = incomingOf(tyraStating('tyra-again', 'female'), takingGender)

    // Act
    const afterFirst = KeptRecords.withRecordChoice(KeptRecords.empty, first)
    const afterNotMerging = KeptRecords.withRecordChoice(afterFirst, notMerging)
    const afterSecond = KeptRecords.withRecordChoice(afterNotMerging, second)

    // Assert
    expect({
      afterFirst: genderOf(KeptRecords.asMergedIn(afterFirst, storedTyra)),
      unchanged: afterNotMerging === afterFirst,
      afterSecond: genderOf(KeptRecords.asMergedIn(afterSecond, storedTyra)),
      sameAsBuiltWhole: afterSecond,
    }).toEqual({
      afterFirst: 'male',
      unchanged: true,
      afterSecond: 'female',
      sameAsBuiltWhole: KeptRecords.fromRecordChoices([first, notMerging, second]),
    })
  })
})

describe('KeptRecords.writesWithMergesAfter', () => {
  it('should write each kept record as with every merge made, the later ones after, reusing the earlier write of one the later make no merge into', () => {
    // Arrange
    const otherTyra = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const intoOtherTyra = Option.some(
      RecordChoice.MergeIntoExistingRecord({
        existing: otherTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )
    const earlierIncomings = [
      incomingOf(tyraStating('tyra', 'male'), takingGender),
      incomingOf(tyraStating('tyra-other', 'other'), intoOtherTyra),
    ]
    const laterIncomings = [
      incomingOf(tyraStating('tyra-placeholder', 'female', { isPlaceholder: true }), takingGender),
    ]
    const earlier = KeptRecords.fromRecordChoices(earlierIncomings)
    const earlierWrites = KeptRecords.writesOf(NO_LINKS, earlier)

    // Act
    const writes = KeptRecords.writesWithMergesAfter(
      NO_LINKS,
      earlier,
      earlierWrites,
      KeptRecords.fromRecordChoices(laterIncomings)
    )

    // Assert
    expect({
      writes,
      reusesEarlierWrite: writes['Patient/p-2'] === earlierWrites['Patient/p-2'],
      tyraGender: Option.map(KeptRecords.writeFor(writes, storedTyra), genderOf),
    }).toEqual({
      writes: KeptRecords.writesOf(
        NO_LINKS,
        KeptRecords.fromRecordChoices([...earlierIncomings, ...laterIncomings])
      ),
      reusesEarlierWrite: true,
      tyraGender: Option.some('female'),
    })
  })
})

describe('KeptRecords.writesWithMergesAfter, a kept record only the later merge into', () => {
  it('should write a kept record no earlier record merges into with the later merges alone', () => {
    // Arrange
    const earlierIncomings = [incomingOf(tyraStating('tyra', 'male'), takingGender)]
    const thirdTyra = stored({ ...tyraWire('tyra'), id: 'p-3' })
    const laterIncomings = [
      incomingOf(
        tyraStating('tyra-placeholder', 'female', { isPlaceholder: true }),
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: thirdTyra,
            fieldsTaken: HashSet.make('gender'),
          })
        )
      ),
    ]
    const earlier = KeptRecords.fromRecordChoices(earlierIncomings)

    // Act
    const writes = KeptRecords.writesWithMergesAfter(
      NO_LINKS,
      earlier,
      KeptRecords.writesOf(NO_LINKS, earlier),
      KeptRecords.fromRecordChoices(laterIncomings)
    )

    // Assert
    expect({
      writes,
      thirdGender: Option.map(KeptRecords.writeFor(writes, thirdTyra), genderOf),
    }).toEqual({
      writes: KeptRecords.writesOf(
        NO_LINKS,
        KeptRecords.fromRecordChoices([...earlierIncomings, ...laterIncomings])
      ),
      thirdGender: Option.some('female'),
    })
  })
})
