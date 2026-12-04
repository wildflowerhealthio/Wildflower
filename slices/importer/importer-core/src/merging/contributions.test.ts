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
import * as Contributions from './contributions.ts'

/**
 * Covers the contributions of an import: one entry's choice at a time, the
 * existing record with them applied, and reading them by existing record.
 */

/** The entry of `copy`'s record, `copy` alone, with `choice` suggested for it. */
const entrySuggesting = (
  copy: PlacedResource.Type,
  choice: Option.Option<RecordChoice.Type>
): PlanEntry.Type => entryOf([copy], Suggestion.make(choice, Suggestion.NoMatch()))

/** `contributions` with what `entry`'s record contributes, bringing the entry's resource as reviewed. */
const withContributionOfReviewed = (
  contributions: Contributions.Type,
  entry: PlanEntry.Type
): Contributions.Type =>
  Option.match(Contributions.contributionOf(entry, PlanEntry.reviewedResourceOf(entry)), {
    onNone: () => contributions,
    onSome: (contribution) => Contributions.withContribution(contributions, contribution),
  })

/**
 * What the records of `entries` contribute, added in the order given, each
 * bringing its entry's resource as reviewed.
 */
const contributionsOf = (entries: readonly PlanEntry.Type[]): Contributions.Type =>
  Arr.reduce(entries, Contributions.empty, withContributionOfReviewed)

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

describe('Contributions.withContribution, a plan’s entries one after another', () => {
  it('should make each choice that merges into a server record a contribution to it, in order, and none for any other choice', () => {
    // Arrange
    const entries = [
      entrySuggesting(tyraStating('tyra', 'male'), takingGender),
      entrySuggesting(tyraStating('x', 'other'), Option.some(RecordChoice.SaveAsNewRecord())),
      entrySuggesting(tyraStating('y', 'other'), Option.none()),
      entrySuggesting(tyraStating('tyra-again', 'female'), takingGender),
    ]

    // Act
    const contributions = contributionsOf(entries)

    // Assert
    expect({
      contributedTo: Contributions.toEachExisting(contributions).map((contributionsToOne) =>
        literalReferenceOf(existingOf(contributionsToOne))
      ),
      gender: genderOf(Contributions.withContributionsApplied(contributions, storedTyra)),
      untouched: Contributions.withContributionsApplied(
        contributions,
        stored({ ...tyraWire('tyra'), id: 'p-2' })
      ).id,
    }).toEqual({
      contributedTo: ['Patient/p-1'],
      gender: 'female',
      untouched: 'p-2',
    })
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
    const contributions = contributionsOf([entrySuggesting(tyraStating('tyra', 'female'), linking)])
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

describe('Contributions.withContribution', () => {
  it('should add a record’s contribution after those already in them, and leave the contributions as they are for a record that contributes nothing', () => {
    // Arrange
    const first = entrySuggesting(tyraStating('tyra', 'male'), takingGender)
    const notMerging = entrySuggesting(
      tyraStating('x', 'other'),
      Option.some(RecordChoice.DontAdd())
    )
    const second = entrySuggesting(tyraStating('tyra-again', 'female'), takingGender)

    // Act
    const afterFirst = withContributionOfReviewed(Contributions.empty, first)
    const afterNotMerging = withContributionOfReviewed(afterFirst, notMerging)
    const afterSecond = withContributionOfReviewed(afterNotMerging, second)

    // Assert
    expect({
      afterFirst: genderOf(Contributions.withContributionsApplied(afterFirst, storedTyra)),
      unchanged: afterNotMerging === afterFirst,
      afterSecond: genderOf(Contributions.withContributionsApplied(afterSecond, storedTyra)),
      sameAsBuiltWhole: Contributions.toEachExisting(afterSecond),
    }).toEqual({
      afterFirst: 'male',
      unchanged: true,
      afterSecond: 'female',
      sameAsBuiltWhole: Contributions.toEachExisting(contributionsOf([first, notMerging, second])),
    })
  })
})

describe('Contributions.toEachExisting', () => {
  it('should give the contributions to each existing record as one list, in merge order', () => {
    // Arrange
    const otherTyra = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const intoOtherTyra = Option.some(
      RecordChoice.MergeIntoExistingRecord({ existing: otherTyra, fieldsTaken: HashSet.empty() })
    )
    const contributions = contributionsOf([
      entrySuggesting(tyraStating('tyra', 'male'), takingGender),
      entrySuggesting(tyraStating('tyra-other', 'other'), intoOtherTyra),
      entrySuggesting(tyraStating('tyra-again', 'female'), takingGender),
    ])

    // Act
    const toEach = Contributions.toEachExisting(contributions)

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
