import { type FhirResource, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { PlanEntry, RecordChoice, Suggestion, type PlacedResource } from '../domain/index.ts'
import {
  copyOf,
  detached,
  entryOf,
  stored,
  storedTyra,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { existingOf } from './apply-to-one-existing.ts'
import * as Contribution from './contribution.ts'
import * as ContributionsByExistingRecord from './contributions-by-existing-record.ts'

/**
 * Covers the contributions of an import: one entry's choice at a time, the
 * existing record with them applied, and reading them by existing record.
 */

/** The entry of `copy`'s record, `copy` alone, with `choice` suggested for it. */
const entrySuggesting = (
  copy: PlacedResource.Type,
  choice: Option.Option<RecordChoice.Type>
): PlanEntry.Type => entryOf([copy], Suggestion.make(choice, Suggestion.NoMatch()))

/** `contributionsByExistingRecord` with what `entry`'s record contributes, bringing the entry's resource as reviewed. */
const withContributionOfReviewed = (
  contributionsByExistingRecord: ContributionsByExistingRecord.Type,
  entry: PlanEntry.Type
): ContributionsByExistingRecord.Type =>
  Option.match(Contribution.fromEntryIfMerge(entry, PlanEntry.reviewedResourceOf(entry)), {
    onNone: () => contributionsByExistingRecord,
    onSome: (contribution) =>
      ContributionsByExistingRecord.withContribution(contributionsByExistingRecord, contribution),
  })

/**
 * What the records of `entries` contribute, added in the order given, each
 * bringing its entry's resource as reviewed.
 */
const contributionsOf = (entries: readonly PlanEntry.Type[]): ContributionsByExistingRecord.Type =>
  Arr.reduce(entries, ContributionsByExistingRecord.empty, withContributionOfReviewed)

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

const genderOf = (resource: FhirResource): unknown =>
  resource.resourceType === 'Patient' ? resource.gender : null

describe('ContributionsByExistingRecord.withContribution, a plan’s entries one after another', () => {
  it('should make each choice that merges into a server record a contribution to it, in order, and none for any other choice', () => {
    // Arrange
    const entries = [
      entrySuggesting(tyraStating('tyra', 'male'), takingGender),
      entrySuggesting(tyraStating('x', 'other'), Option.some(RecordChoice.SaveAsNewRecord())),
      entrySuggesting(tyraStating('y', 'other'), Option.none()),
      entrySuggesting(tyraStating('tyra-again', 'female'), takingGender),
    ]

    // Act
    const contributionsByExistingRecord = contributionsOf(entries)

    // Assert
    expect({
      contributedTo: ContributionsByExistingRecord.toEachExisting(
        contributionsByExistingRecord
      ).map((contributionsToOne) => literalReferenceOf(existingOf(contributionsToOne))),
      gender: genderOf(
        ContributionsByExistingRecord.applyTo(contributionsByExistingRecord, storedTyra)
      ),
      untouched: ContributionsByExistingRecord.applyTo(
        contributionsByExistingRecord,
        stored({ ...tyraWire('tyra'), id: 'p-2' })
      ).id,
    }).toEqual({
      contributedTo: ['Patient/p-1'],
      gender: 'female',
      untouched: 'p-2',
    })
  })
})

describe('ContributionsByExistingRecord.applyTo', () => {
  it('should be the existing record itself while nothing contributes to it', () => {
    // Act
    const applied = ContributionsByExistingRecord.applyTo(
      ContributionsByExistingRecord.empty,
      storedTyra
    )

    // Assert
    expect(applied).toBe(storedTyra)
  })

  it('should build on the first contribution’s copy of the existing record, not the one it is handed', () => {
    // Arrange — a link into one copy of Tyra's server record, read through another
    const linking = Option.some(
      RecordChoice.MergeIntoExistingRecord({ existing: storedTyra, fieldsTaken: HashSet.empty() })
    )
    const contributionsByExistingRecord = contributionsOf([
      entrySuggesting(tyraStating('tyra', 'female'), linking),
    ])
    const otherCopy = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const applied = ContributionsByExistingRecord.applyTo(contributionsByExistingRecord, otherCopy)

    // Assert
    expect({ isFirstCopy: applied === storedTyra, isOtherCopy: applied === otherCopy }).toEqual({
      isFirstCopy: true,
      isOtherCopy: false,
    })
  })
})

describe('ContributionsByExistingRecord.withContribution', () => {
  it('should add a record’s contribution after those already in them, and leave the contributions as they are for a record that contributes nothing', () => {
    // Arrange
    const first = entrySuggesting(tyraStating('tyra', 'male'), takingGender)
    const notMerging = entrySuggesting(
      tyraStating('x', 'other'),
      Option.some(RecordChoice.DontAdd())
    )
    const second = entrySuggesting(tyraStating('tyra-again', 'female'), takingGender)

    // Act
    const afterFirst = withContributionOfReviewed(ContributionsByExistingRecord.empty, first)
    const afterNotMerging = withContributionOfReviewed(afterFirst, notMerging)
    const afterSecond = withContributionOfReviewed(afterNotMerging, second)

    // Assert
    expect({
      afterFirst: genderOf(ContributionsByExistingRecord.applyTo(afterFirst, storedTyra)),
      unchanged: afterNotMerging === afterFirst,
      afterSecond: genderOf(ContributionsByExistingRecord.applyTo(afterSecond, storedTyra)),
      sameAsBuiltWhole: ContributionsByExistingRecord.toEachExisting(afterSecond),
    }).toEqual({
      afterFirst: 'male',
      unchanged: true,
      afterSecond: 'female',
      sameAsBuiltWhole: ContributionsByExistingRecord.toEachExisting(
        contributionsOf([first, notMerging, second])
      ),
    })
  })
})

describe('ContributionsByExistingRecord.toEachExisting', () => {
  it('should give the contributions to each existing record as one list, in merge order', () => {
    // Arrange
    const otherTyra = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const intoOtherTyra = Option.some(
      RecordChoice.MergeIntoExistingRecord({ existing: otherTyra, fieldsTaken: HashSet.empty() })
    )
    const contributionsByExistingRecord = contributionsOf([
      entrySuggesting(tyraStating('tyra', 'male'), takingGender),
      entrySuggesting(tyraStating('tyra-other', 'other'), intoOtherTyra),
      entrySuggesting(tyraStating('tyra-again', 'female'), takingGender),
    ])

    // Act
    const toEach = ContributionsByExistingRecord.toEachExisting(contributionsByExistingRecord)

    // Assert
    expect(
      toEach
        .map((contributionsToOne) =>
          contributionsToOne.map(({ existing, incomingResource }) => ({
            existing: existing.id,
            gender: genderOf(incomingResource),
          }))
        )
        .toSorted(([a], [b]) => a.existing.localeCompare(b.existing))
    ).toEqual([
      [
        { existing: 'p-1', gender: 'male' },
        { existing: 'p-1', gender: 'female' },
      ],
      [{ existing: 'p-2', gender: 'other' }],
    ])
  })
})
