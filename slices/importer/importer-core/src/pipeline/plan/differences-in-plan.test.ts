import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Equal, HashMap, HashSet, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import * as IncomingRecord from '../4-group/incoming-record.ts'
import { planOf } from '../7-resolve/resolve-plan.test-helpers.ts'
import * as ComparableReferences from '../merging/differences-of/comparable-references.ts'
import { differencesOf } from '../merging/differences-of/differences-of.ts'
import { Difference } from '../merging/index.ts'
import {
  candidate,
  copyOf,
  detached,
  serverHolding,
  OTHER_SOURCE,
  prescriptionWire,
  SOURCE,
  stored,
  tyraWire,
} from './import-plan.test-helpers.ts'
import {
  differencesInPlan,
  type DifferencesInPlan,
  ImportPlan,
  PlannedRecord,
  possibleMergesOf,
  RecordChoice,
} from './index.ts'
import * as KeptRecords from './kept-records.ts'

/**
 * Covers a planned record's differences from a record it could merge into,
 * after the merges of the records ahead of it in merge order, by their
 * effective choices: for one pair, and for every record's existing records
 * at once against the same differences worked out with no fold.
 */

/** The differences of `copy`'s record in `plan` from `existing`. */
const differencesOfCopy = (
  plan: ImportPlan.Type,
  copy: PlacedResource.Type,
  existing: FhirResourceWithId
): DifferencesInPlan =>
  Option.getOrThrow(differencesInPlan(plan, IncomingRecord.recordKeyOf(copy), existing))

const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })

/** One stored Tyra carrying both sources' identifiers, so a record keyed in either is her. */
const sharedStored = stored({
  ...tyraWire('tyra'),
  id: 'p-1',
  identifier: [
    { system: SOURCE, value: 'tyra' },
    { system: OTHER_SOURCE, value: 'tyra-at-other' },
  ],
})

/** Tyra from `a.har`, stating her gender as female. */
const first = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'a.har')

/** Tyra from `b.pdf`, keyed in the other source and stating her gender as male. */
const second = copyOf(
  detached(tyraWire('tyra-at-other', { gender: 'male' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf'
)

/** The plan of `first` and `second`, both found by identifier as `sharedStored`. */
const twoRecordsIntoOne = (): ImportPlan.Type =>
  planOf(
    [first, second],
    serverHolding([
      [IncomingRecord.recordKeyOf(first), [candidate(sharedStored, 'certain', 'identifier')]],
      [IncomingRecord.recordKeyOf(second), [candidate(sharedStored, 'certain', 'identifier')]],
    ])
  )

describe('differencesInPlan', () => {
  it('should give a field that fills a gap and one that overwrites for the record’s own suggested target, beside the two records compared', () => {
    // Arrange
    const tyra = copyOf(
      detached(tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' })),
      'tyra'
    )
    const plan = planOf(
      [tyra],
      serverHolding([
        [IncomingRecord.recordKeyOf(tyra), [candidate(storedTyra, 'certain', 'identifier')]],
      ])
    )

    // Act
    const { incoming, kept, differences } = differencesOfCopy(plan, tyra, storedTyra)

    // Assert
    expect({ incoming, kept, differences }).toEqual({
      incoming: tyra.resource,
      kept: storedTyra,
      differences: [
        Difference.Overwrites({ field: 'birthDate' }),
        Difference.FillsGap({ field: 'gender' }),
      ],
    })
  })

  it('should compare against a candidate that is not the record’s current choice', () => {
    // Arrange
    const tyra = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra')
    const plan = planOf([tyra])
    const candidateTyra = stored({ ...tyraWire('other'), id: 'p-9' })

    // Act
    const { differences } = differencesOfCopy(plan, tyra, candidateTyra)

    // Assert
    expect({
      choice: plan.records[0]?.suggestion.choice,
      differences,
    }).toEqual({
      choice: Option.some(RecordChoice.SaveAsNewRecord()),
      differences: [Difference.FillsGap({ field: 'gender' })],
    })
  })

  it('should measure a later record after an earlier one’s merge, and see the gap again once the earlier record is not added', () => {
    // Arrange
    const plan = twoRecordsIntoOne()
    const withFirstNotAdded = ImportPlan.choose(
      plan,
      [IncomingRecord.recordKeyOf(first)],
      RecordChoice.DontAdd()
    )

    // Act
    const [afterMerge, afterDontAdd] = [plan, withFirstNotAdded].map(
      (reviewed) => differencesOfCopy(reviewed, second, sharedStored).differences
    )

    // Assert
    expect({ afterMerge, afterDontAdd }).toEqual({
      afterMerge: [Difference.Overwrites({ field: 'gender' })],
      afterDontAdd: [Difference.FillsGap({ field: 'gender' })],
    })
  })

  it('should compare an edited record by its edit', () => {
    // Arrange
    const tyra = copyOf(detached(tyraWire('tyra')), 'tyra')
    const edit = detached(tyraWire('tyra', { birthDate: '1990-01-03' }))
    const plan = ImportPlan.setEdit(
      planOf(
        [tyra],
        serverHolding([
          [IncomingRecord.recordKeyOf(tyra), [candidate(storedTyra, 'certain', 'identifier')]],
        ])
      ),
      IncomingRecord.recordKeyOf(tyra),
      Option.some(edit)
    )

    // Act
    const { incoming, differences } = differencesOfCopy(plan, tyra, storedTyra)

    // Assert
    expect({ incoming, differences }).toEqual({
      incoming: edit,
      differences: [Difference.Overwrites({ field: 'birthDate' })],
    })
  })

  it('should give nothing for a record the plan does not hold', () => {
    // Arrange
    const plan = planOf([first])

    // Act
    const differences = differencesInPlan(plan, IncomingRecord.recordKeyOf(second), storedTyra)

    // Assert
    expect(differences).toEqual(Option.none())
  })

  it('should never let a record see its own merge or a later record’s', () => {
    // Arrange
    const plan = ImportPlan.choose(
      twoRecordsIntoOne(),
      [IncomingRecord.recordKeyOf(second)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedStored,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { kept, differences } = differencesOfCopy(plan, first, sharedStored)

    // Assert
    expect({ kept, differences }).toEqual({
      kept: sharedStored,
      differences: [Difference.FillsGap({ field: 'gender' })],
    })
  })
})

/** Tyra as the placeholder a reference names, keyed in the source of `first` and stating her birth date otherwise; last in merge order. */
const placeholderTyra = copyOf(
  detached(tyraWire('tyra-placeholder', { birthDate: '1990-01-05' })),
  'tyra#placeholder',
  'a.har',
  { isPlaceholder: true }
)

/** A prescription nothing on the server is found for. */
const unmatchedPrescription = copyOf(
  detached(prescriptionWire('rx-1', { system: SOURCE, value: 'dr-1' })),
  'rx-1'
)

/** The plan of Tyra's placeholder, `first`, a prescription and `second`, every Tyra found by identifier as `sharedStored` and the placeholder also by name as `storedTyra`. */
const fourRecords = (): ImportPlan.Type =>
  planOf(
    [placeholderTyra, first, unmatchedPrescription, second],
    serverHolding([
      [
        IncomingRecord.recordKeyOf(placeholderTyra),
        [
          candidate(sharedStored, 'certain', 'identifier'),
          candidate(stored({ ...tyraWire('tyra'), id: 'p-2' }), 'probable', 'name'),
        ],
      ],
      [IncomingRecord.recordKeyOf(first), [candidate(sharedStored, 'certain', 'identifier')]],
      [IncomingRecord.recordKeyOf(second), [candidate(sharedStored, 'certain', 'identifier')]],
    ])
  )

/** A choice a reviewer can make of any record: a merge into the shared Tyra or another, with any fields taken. */
const anyChoiceArbitrary: fc.Arbitrary<RecordChoice.Type> = fc.oneof(
  fc.constant(RecordChoice.SaveAsNewRecord()),
  fc.constant(RecordChoice.DontAdd()),
  fc
    .record({
      existing: fc.constantFrom(sharedStored, stored({ ...tyraWire('other'), id: 'p-9' })),
      fieldsTaken: fc.subarray(['gender', 'birthDate', 'name']),
    })
    .map(({ existing, fieldsTaken }) =>
      RecordChoice.MergeIntoExistingRecord({
        existing,
        fieldsTaken: HashSet.fromIterable(fieldsTaken),
      })
    )
)

/** One record's review: a choice or none, and an edit stating another gender or none. */
const reviewArbitrary = fc.record({
  choice: fc.option(anyChoiceArbitrary, { nil: null }),
  isEdited: fc.boolean(),
})

/** {@link fourRecords} with each record reviewed: its choice made and, when edited, its gender edited. */
const reviewedPlanArbitrary: fc.Arbitrary<ImportPlan.Type> = fc
  .array(reviewArbitrary, { minLength: 4, maxLength: 4 })
  .map((reviews) => {
    const suggested = fourRecords()
    return suggested.records.reduce((reviewed, planned, index) => {
      const review = reviews[index]
      if (review === undefined) return reviewed
      const chosen =
        review.choice === null
          ? reviewed
          : ImportPlan.choose(reviewed, [planned.record.key], review.choice)
      return review.isEdited
        ? ImportPlan.setEdit(
            chosen,
            planned.record.key,
            Option.some(detached({ ...tyraWire('edited'), gender: 'other' }))
          )
        : chosen
    }, suggested)
  })

/**
 * The differences of `planned` from `existing` as worked out with no fold:
 * the records ahead of it in merge order taken from the plan sorted whole
 * (`IncomingRecord.inMergeOrder`, `Arr.takeWhile`), their kept records built
 * whole as reviewed (`KeptRecords.fromRecordChoices`), and the comparable
 * references worked out of the records again.
 */
const differencesAheadOf = (
  plan: ImportPlan.Type,
  planned: PlannedRecord.Type,
  existing: FhirResourceWithId
): DifferencesInPlan => {
  const ahead = Arr.takeWhile(
    IncomingRecord.inMergeOrder(plan.records, ({ record }) => record),
    ({ record }) => !Equal.equals(record.key, planned.record.key)
  )
  const incoming = PlannedRecord.reviewedResourceOf(planned)
  const kept = KeptRecords.asMergedIn(
    KeptRecords.fromRecordChoices(ahead.map(KeptRecords.asReviewed)),
    existing
  )
  return {
    incoming,
    kept,
    differences: differencesOf(incoming, kept, ComparableReferences.of(plan.records)),
  }
}

describe('possibleMergesOf', () => {
  it('should give every record and existing record its differences from the existing record as the records ahead of it in merge order leave it, and no entry for a record with no existing record', () => {
    fc.assert(
      fc.property(reviewedPlanArbitrary, (plan) => {
        const possibleMerges = possibleMergesOf(plan)
        expect(plan.records.map(({ record }) => HashMap.get(possibleMerges, record.key))).toEqual(
          plan.records.map((planned) =>
            Option.map(
              Option.liftPredicate(
                PlannedRecord.existingRecordsOf(planned),
                Arr.isNonEmptyReadonlyArray
              ),
              (existingRecords) =>
                existingRecords.map(({ resource, knownBy }) => ({
                  existing: resource,
                  knownBy,
                  inPlan: differencesAheadOf(plan, planned, resource),
                }))
            )
          )
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should give a record whose kept records a choice leaves as they were the same differences, the same objects, after that choice', () => {
    // Arrange
    const plan = fourRecords()
    const firstKey = IncomingRecord.recordKeyOf(first)
    const before = possibleMergesOf(plan)
    const chosen = ImportPlan.choose(
      plan,
      [IncomingRecord.recordKeyOf(unmatchedPrescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const after = possibleMergesOf(chosen)

    // Assert
    const inPlanOf = (possibleMerges: typeof before): readonly DifferencesInPlan[] =>
      Option.getOrThrow(HashMap.get(possibleMerges, firstKey)).map(({ inPlan }) => inPlan)
    expect(
      Arr.zipWith(inPlanOf(before), inPlanOf(after), (earlier, later) => ({
        incoming: earlier.incoming === later.incoming,
        kept: earlier.kept === later.kept,
        differences: earlier.differences === later.differences,
        differing: later.differences.length,
      }))
    ).toEqual([{ incoming: true, kept: true, differences: true, differing: 1 }])
  })

  it('should give another record the same possible merges, the same array, after one record’s choice changes', () => {
    // Arrange
    const plan = fourRecords()
    const firstKey = IncomingRecord.recordKeyOf(first)
    const before = possibleMergesOf(plan)
    const chosen = ImportPlan.choose(
      plan,
      [IncomingRecord.recordKeyOf(unmatchedPrescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const after = possibleMergesOf(chosen)

    // Assert
    const [earlier, later] = [before, after].map((possibleMerges) =>
      Option.getOrThrow(HashMap.get(possibleMerges, firstKey))
    )
    expect({ isSameArray: earlier === later, merges: later?.length }).toEqual({
      isSameArray: true,
      merges: 1,
    })
  })

  it('should give a record a new list once a record ahead of it changes the kept record it would merge into', () => {
    // Arrange
    const plan = twoRecordsIntoOne()
    const secondKey = IncomingRecord.recordKeyOf(second)
    const before = possibleMergesOf(plan)
    const chosen = ImportPlan.choose(
      plan,
      [IncomingRecord.recordKeyOf(first)],
      RecordChoice.DontAdd()
    )

    // Act
    const after = possibleMergesOf(chosen)

    // Assert
    const [earlier, later] = [before, after].map((possibleMerges) =>
      Option.getOrThrow(HashMap.get(possibleMerges, secondKey))
    )
    expect({
      isSameArray: earlier === later,
      differences: [earlier, later].map((merges) =>
        merges?.map(({ inPlan }) => inPlan.differences)
      ),
    }).toEqual({
      isSameArray: false,
      differences: [
        [[Difference.Overwrites({ field: 'gender' })]],
        [[Difference.FillsGap({ field: 'gender' })]],
      ],
    })
  })

  it('should measure the later of two records into one existing record after the earlier one’s merge', () => {
    // Arrange
    const plan = twoRecordsIntoOne()

    // Act
    const possibleMerges = possibleMergesOf(plan)

    // Assert
    expect(
      [first, second].map((copy) =>
        HashMap.get(possibleMerges, IncomingRecord.recordKeyOf(copy)).pipe(
          Option.map((merges) => merges.map(({ inPlan }) => inPlan.differences))
        )
      )
    ).toEqual([
      Option.some([[Difference.FillsGap({ field: 'gender' })]]),
      Option.some([[Difference.Overwrites({ field: 'gender' })]]),
    ])
  })
})
