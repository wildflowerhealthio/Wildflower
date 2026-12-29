import { type FhirResource, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  Contribution,
  ContributionsMemo,
  MergeSequence,
  type PlanEntry,
  RecordChoice,
  Suggestion,
  type FileSetRecord,
  RecordReviewed,
} from '../domain/index.ts'
import {
  fileSetRecordOf,
  detached,
  entryOf,
  stored,
  storedTyra,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import * as MergeSequencesByRecordMergedInto from './merge-sequences-by-record-merged-into.ts'

/**
 * Covers the contributions of an import: one entry's choice at a time, the
 * existing record with them applied, and reading them by existing record.
 */

/** The entry of the record `fileSetRecord` alone makes, with `choice` suggested for it. */
const entrySuggesting = (
  fileSetRecord: FileSetRecord.Type,
  choice: Option.Option<RecordChoice.Type>
): PlanEntry.Type => entryOf([fileSetRecord], () => Suggestion.make(choice, Suggestion.NoMatch()))

/** What `entry`'s record contributes to the existing record it merges into, bringing the entry's resource as reviewed; `None` when it merges into none. */
const contributionOfReviewed = (entry: PlanEntry.Type): Option.Option<Contribution.Type> =>
  Option.map(
    Option.filter(
      RecordReviewed.effectiveChoiceOf(entry),
      RecordChoice.is('MergeIntoExistingRecord')
    ),
    (merge) =>
      Contribution.fromMerge(entry, merge, merge.existing, RecordReviewed.reviewedResourceOf(entry))
  )

/** `mergeSequencesByRecordMergedInto` with what `entry`'s record contributes, bringing the entry's resource as reviewed. */
const withContributionOfReviewed = (
  mergeSequencesByRecordMergedInto: MergeSequencesByRecordMergedInto.Type,
  entry: PlanEntry.Type
): MergeSequencesByRecordMergedInto.Type =>
  Option.match(contributionOfReviewed(entry), {
    onNone: () => mergeSequencesByRecordMergedInto,
    onSome: (contribution) =>
      MergeSequencesByRecordMergedInto.withContribution(
        mergeSequencesByRecordMergedInto,
        contribution
      ),
  })

/**
 * What the records of `entries` contribute, added in the order given, each
 * bringing its entry's resource as reviewed.
 */
const contributionsOf = (
  entries: readonly PlanEntry.Type[]
): MergeSequencesByRecordMergedInto.Type =>
  Arr.reduce(entries, MergeSequencesByRecordMergedInto.empty, withContributionOfReviewed)

/** A file-set record of Tyra keyed by `value`, stating `gender`. */
const tyraStating = (
  value: string,
  gender: string,
  overrides: Partial<FileSetRecord.Type> = {}
): FileSetRecord.Type =>
  fileSetRecordOf(detached(tyraWire(value, { gender })), value, 'a.har', overrides)

const takingGender = Option.some(
  RecordChoice.MergeIntoExistingRecord({
    existing: storedTyra,
    fieldsTaken: HashSet.make('gender'),
  })
)

const genderOf = (resource: FhirResource): unknown =>
  resource.resourceType === 'Patient' ? resource.gender : null

/** Every merge sequence `mergeSequencesByRecordMergedInto` holds, one per existing record. */
const mergeSequencesOf = (
  mergeSequencesByRecordMergedInto: MergeSequencesByRecordMergedInto.Type
): readonly MergeSequence.Type[] => TextKeyedMap.toValues(mergeSequencesByRecordMergedInto)

/** Every merge sequence `mergeSequencesByRecordMergedInto` holds, ordered by its existing record's id. */
const sequencesByExistingId = (
  mergeSequencesByRecordMergedInto: MergeSequencesByRecordMergedInto.Type
): readonly MergeSequence.Type[] =>
  mergeSequencesOf(mergeSequencesByRecordMergedInto).toSorted((a, b) =>
    MergeSequence.intoOf(a).id.localeCompare(MergeSequence.intoOf(b).id)
  )

describe('MergeSequencesByRecordMergedInto.withContribution, a plan’s entries one after another', () => {
  it('should make each choice that merges into a server record a contribution to it, in order, and none for any other choice', () => {
    // Arrange
    const entries = [
      entrySuggesting(tyraStating('tyra', 'male'), takingGender),
      entrySuggesting(tyraStating('x', 'other'), Option.some(RecordChoice.SaveAsNewRecord())),
      entrySuggesting(tyraStating('y', 'other'), Option.none()),
      entrySuggesting(tyraStating('tyra-again', 'female'), takingGender),
    ]

    // Act
    const mergeSequencesByRecordMergedInto = contributionsOf(entries)

    // Assert
    expect({
      contributedTo: mergeSequencesOf(mergeSequencesByRecordMergedInto).map((mergeSequence) =>
        literalReferenceOf(MergeSequence.intoOf(mergeSequence))
      ),
      gender: genderOf(
        MergeSequencesByRecordMergedInto.applyTo(
          ContributionsMemo.make(),
          mergeSequencesByRecordMergedInto,
          storedTyra
        )
      ),
      untouched: MergeSequencesByRecordMergedInto.applyTo(
        ContributionsMemo.make(),
        mergeSequencesByRecordMergedInto,
        stored({ ...tyraWire('tyra'), id: 'p-2' })
      ).id,
    }).toEqual({
      contributedTo: ['Patient/p-1'],
      gender: 'female',
      untouched: 'p-2',
    })
  })

  it('should hold the contributions to each existing record as one merge sequence, in the order added', () => {
    // Arrange
    const otherTyra = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const intoOtherTyra = Option.some(
      RecordChoice.MergeIntoExistingRecord({ existing: otherTyra, fieldsTaken: HashSet.empty() })
    )
    const mergeSequencesByRecordMergedInto = contributionsOf([
      entrySuggesting(tyraStating('tyra', 'male'), takingGender),
      entrySuggesting(tyraStating('tyra-other', 'other'), intoOtherTyra),
      entrySuggesting(tyraStating('tyra-again', 'female'), takingGender),
    ])

    // Act
    const toEach = mergeSequencesOf(mergeSequencesByRecordMergedInto)

    // Assert
    expect(
      toEach
        .map((mergeSequence) =>
          mergeSequence.map((contribution) => ({
            existing: contribution.into.id,
            gender: genderOf(Contribution.resourceOf(contribution)),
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

describe('MergeSequencesByRecordMergedInto.applyTo', () => {
  it('should be the existing record itself while nothing contributes to it', () => {
    // Act
    const applied = MergeSequencesByRecordMergedInto.applyTo(
      ContributionsMemo.make(),
      MergeSequencesByRecordMergedInto.empty,
      storedTyra
    )

    // Assert
    expect(applied).toBe(storedTyra)
  })

  it('should build on the first contribution’s instance of the existing record, not the one it is handed', () => {
    // Arrange — a link into one instance of Tyra's server record, read through another
    const linking = Option.some(
      RecordChoice.MergeIntoExistingRecord({ existing: storedTyra, fieldsTaken: HashSet.empty() })
    )
    const mergeSequencesByRecordMergedInto = contributionsOf([
      entrySuggesting(tyraStating('tyra', 'female'), linking),
    ])
    const otherInstance = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const applied = MergeSequencesByRecordMergedInto.applyTo(
      ContributionsMemo.make(),
      mergeSequencesByRecordMergedInto,
      otherInstance
    )

    // Assert
    expect({
      isFirstInstance: applied === storedTyra,
      isOtherInstance: applied === otherInstance,
    }).toEqual({
      isFirstInstance: true,
      isOtherInstance: false,
    })
  })
})

describe('MergeSequencesByRecordMergedInto.withContribution', () => {
  it('should add a record’s contribution after those already in them, and leave the contributions as they are for a record that contributes nothing', () => {
    // Arrange
    const first = entrySuggesting(tyraStating('tyra', 'male'), takingGender)
    const notMerging = entrySuggesting(
      tyraStating('x', 'other'),
      Option.some(RecordChoice.DontAdd())
    )
    const second = entrySuggesting(tyraStating('tyra-again', 'female'), takingGender)

    // Act
    const afterFirst = withContributionOfReviewed(MergeSequencesByRecordMergedInto.empty, first)
    const afterNotMerging = withContributionOfReviewed(afterFirst, notMerging)
    const afterSecond = withContributionOfReviewed(afterNotMerging, second)

    // Assert
    expect({
      afterFirst: genderOf(
        MergeSequencesByRecordMergedInto.applyTo(ContributionsMemo.make(), afterFirst, storedTyra)
      ),
      unchanged: afterNotMerging === afterFirst,
      afterSecond: genderOf(
        MergeSequencesByRecordMergedInto.applyTo(ContributionsMemo.make(), afterSecond, storedTyra)
      ),
      sameAsBuiltWhole: mergeSequencesOf(afterSecond),
    }).toEqual({
      afterFirst: 'male',
      unchanged: true,
      afterSecond: 'female',
      sameAsBuiltWhole: mergeSequencesOf(contributionsOf([first, notMerging, second])),
    })
  })
})

describe('MergeSequencesByRecordMergedInto.fromContributions', () => {
  it('should give the merge sequences that adding each contribution in order gives', () => {
    // Arrange
    const otherTyra = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const intoOtherTyra = Option.some(
      RecordChoice.MergeIntoExistingRecord({ existing: otherTyra, fieldsTaken: HashSet.empty() })
    )
    const contributions = Arr.filterMap(
      [
        entrySuggesting(tyraStating('tyra', 'male'), takingGender),
        entrySuggesting(tyraStating('tyra-other', 'other'), intoOtherTyra),
        entrySuggesting(tyraStating('tyra-again', 'female'), takingGender),
      ],
      contributionOfReviewed
    )
    const addedOneByOne = Arr.reduce(
      contributions,
      MergeSequencesByRecordMergedInto.empty,
      MergeSequencesByRecordMergedInto.withContribution
    )

    // Act
    const madeWhole = MergeSequencesByRecordMergedInto.fromContributions(contributions)

    // Assert
    expect({
      lengths: sequencesByExistingId(madeWhole).map((mergeSequence) => mergeSequence.length),
      sequences: sequencesByExistingId(madeWhole),
    }).toEqual({ lengths: [2, 1], sequences: sequencesByExistingId(addedOneByOne) })
  })

  it('should hold no merge sequence when there are no contributions', () => {
    // Act
    const madeWhole = MergeSequencesByRecordMergedInto.fromContributions([])

    // Assert
    expect(mergeSequencesOf(madeWhole)).toEqual([])
  })
})
