import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, HashSet, Option, Record } from 'effect'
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
import * as PlannedRecord from '../plan/planned-record.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import * as Contributions from './contributions.ts'

/**
 * Covers the contributions of an import: built whole from the records'
 * choices, in merge order whatever order the records come in, and one
 * record's choice at a time.
 */

/** A record of `copy` alone, with `choice` suggested for it. */
const plannedRecordOf = (
  copy: PlacedResource.Type,
  choice: Option.Option<RecordChoice.Type>
): PlannedRecord.Type => plannedOf([copy], Suggestion.make(choice, Suggestion.NoMatch()))

/** What `records` contribute, each bringing its resource as reviewed. */
const contributionsOf = (records: readonly PlannedRecord.Type[]): Contributions.Type =>
  Contributions.fromRecordChoices(
    records.map((planned) => ({ planned })),
    ({ planned }) => PlannedRecord.reviewedResourceOf(planned)
  )

/** `contributions` with what `planned` contributes, bringing its resource as reviewed. */
const withContributionOfReviewed = (
  contributions: Contributions.Type,
  planned: PlannedRecord.Type
): Contributions.Type =>
  Contributions.withContributionOf(
    contributions,
    planned,
    PlannedRecord.reviewedResourceOf(planned)
  )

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

describe('Contributions.fromRecordChoices', () => {
  it('should make each choice that merges into a server record a contribution to it, in order, and none for any other choice', () => {
    // Arrange
    const records = [
      plannedRecordOf(tyraStating('tyra', 'male'), takingGender),
      plannedRecordOf(tyraStating('x', 'other'), Option.some(RecordChoice.SaveAsNewRecord())),
      plannedRecordOf(tyraStating('y', 'other'), Option.none()),
      plannedRecordOf(tyraStating('tyra-again', 'female'), takingGender),
    ]

    // Act
    const contributions = contributionsOf(records)

    // Assert
    expect({
      contributedTo: Arr.fromIterable(HashMap.keys(contributions)),
      gender: genderOf(Contributions.withContributionsApplied(contributions, storedTyra)),
      written: Option.map(
        Contributions.writeFor(Contributions.writesOf(NO_LINKS, contributions), storedTyra),
        literalReferenceOf
      ),
      untouched: Contributions.withContributionsApplied(
        contributions,
        stored({ ...tyraWire('tyra'), id: 'p-2' })
      ).id,
    }).toEqual({
      contributedTo: ['Patient/p-1'],
      gender: 'female',
      written: Option.some('Patient/p-1'),
      untouched: 'p-2',
    })
  })

  it('should add a decoded record’s contribution before a placeholder’s, whatever order they come in', () => {
    // Arrange
    const placeholder = plannedRecordOf(
      tyraStating('tyra-placeholder', 'male', { isPlaceholder: true }),
      takingGender
    )
    const decoded = plannedRecordOf(tyraStating('tyra', 'female'), takingGender)

    // Act
    const contributions = contributionsOf([placeholder, decoded])

    // Assert
    expect(genderOf(Contributions.withContributionsApplied(contributions, storedTyra))).toBe('male')
  })
})

describe('Contributions.withContributionsApplied', () => {
  it('should be the existing record itself while nothing contributes to it', () => {
    // Act
    const applied = Contributions.withContributionsApplied(Contributions.empty, storedTyra)

    // Assert
    expect(applied).toBe(storedTyra)
  })

  it('should build on the first contribution’s copy of the existing record, not the one it is handed', () => {
    // Arrange — a link into one copy of Tyra's server record, read through another
    const linking = Option.some(
      RecordChoice.MergeIntoExistingRecord({ existing: storedTyra, fieldsTaken: HashSet.empty() })
    )
    const contributions = contributionsOf([plannedRecordOf(tyraStating('tyra', 'female'), linking)])
    const otherCopy = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const applied = Contributions.withContributionsApplied(contributions, otherCopy)

    // Assert
    expect({ isFirstCopy: applied === storedTyra, isOtherCopy: applied === otherCopy }).toEqual({
      isFirstCopy: true,
      isOtherCopy: false,
    })
  })
})

describe('Contributions.withContributionOf', () => {
  it('should add a record’s contribution after those already in them, and leave the contributions as they are for a record that contributes nothing', () => {
    // Arrange
    const first = plannedRecordOf(tyraStating('tyra', 'male'), takingGender)
    const notMerging = plannedRecordOf(
      tyraStating('x', 'other'),
      Option.some(RecordChoice.DontAdd())
    )
    const second = plannedRecordOf(tyraStating('tyra-again', 'female'), takingGender)

    // Act
    const afterFirst = withContributionOfReviewed(Contributions.empty, first)
    const afterNotMerging = withContributionOfReviewed(afterFirst, notMerging)
    const afterSecond = withContributionOfReviewed(afterNotMerging, second)

    // Assert
    expect({
      afterFirst: genderOf(Contributions.withContributionsApplied(afterFirst, storedTyra)),
      unchanged: afterNotMerging === afterFirst,
      afterSecond: genderOf(Contributions.withContributionsApplied(afterSecond, storedTyra)),
      sameAsBuiltWhole: byStoredLiteral(afterSecond),
    }).toEqual({
      afterFirst: 'male',
      unchanged: true,
      afterSecond: 'female',
      sameAsBuiltWhole: byStoredLiteral(contributionsOf([first, notMerging, second])),
    })
  })
})

describe('Contributions.writesWithContributionsAfter', () => {
  it('should write each existing record with every contribution applied, the later ones after, reusing the earlier write of one the later contribute nothing to', () => {
    // Arrange
    const otherTyra = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const intoOtherTyra = Option.some(
      RecordChoice.MergeIntoExistingRecord({
        existing: otherTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )
    const earlierRecords = [
      plannedRecordOf(tyraStating('tyra', 'male'), takingGender),
      plannedRecordOf(tyraStating('tyra-other', 'other'), intoOtherTyra),
    ]
    const laterRecords = [
      plannedRecordOf(
        tyraStating('tyra-placeholder', 'female', { isPlaceholder: true }),
        takingGender
      ),
    ]
    const earlier = contributionsOf(earlierRecords)
    const earlierWrites = Contributions.writesOf(NO_LINKS, earlier)

    // Act
    const writes = Contributions.writesWithContributionsAfter(
      NO_LINKS,
      earlier,
      earlierWrites,
      contributionsOf(laterRecords)
    )

    // Assert
    expect({
      writes: byStoredLiteral(writes),
      reusesEarlierWrite:
        HashMap.unsafeGet(writes, 'Patient/p-2') ===
        HashMap.unsafeGet(earlierWrites, 'Patient/p-2'),
      tyraGender: Option.map(Contributions.writeFor(writes, storedTyra), genderOf),
    }).toEqual({
      writes: byStoredLiteral(
        Contributions.writesOf(NO_LINKS, contributionsOf([...earlierRecords, ...laterRecords]))
      ),
      reusesEarlierWrite: true,
      tyraGender: Option.some('female'),
    })
  })
})

describe('Contributions.writesWithContributionsAfter, an existing record only the later contribute to', () => {
  it('should write an existing record no earlier record contributes to with the later contributions alone', () => {
    // Arrange
    const earlierRecords = [plannedRecordOf(tyraStating('tyra', 'male'), takingGender)]
    const thirdTyra = stored({ ...tyraWire('tyra'), id: 'p-3' })
    const laterRecords = [
      plannedRecordOf(
        tyraStating('tyra-placeholder', 'female', { isPlaceholder: true }),
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: thirdTyra,
            fieldsTaken: HashSet.make('gender'),
          })
        )
      ),
    ]
    const earlier = contributionsOf(earlierRecords)

    // Act
    const writes = Contributions.writesWithContributionsAfter(
      NO_LINKS,
      earlier,
      Contributions.writesOf(NO_LINKS, earlier),
      contributionsOf(laterRecords)
    )

    // Assert
    expect({
      writes: byStoredLiteral(writes),
      thirdGender: Option.map(Contributions.writeFor(writes, thirdTyra), genderOf),
    }).toEqual({
      writes: byStoredLiteral(
        Contributions.writesOf(NO_LINKS, contributionsOf([...earlierRecords, ...laterRecords]))
      ),
      thirdGender: Option.some('female'),
    })
  })
})
