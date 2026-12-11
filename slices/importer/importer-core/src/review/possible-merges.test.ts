import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Equal, HashMap, HashSet, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import { differencesOf } from '../domain/differences/differences-of.ts'
import * as EquivalentLiteralReferences from '../domain/differences/equivalent-literal-references.ts'
import {
  ExistingRecord,
  Difference,
  ImportPlan,
  PlanEntry,
  RecordChoice,
  IncomingRecord,
  PlacedResource,
} from '../domain/index.ts'
import { Contribution, MergeSequencesByExistingRecord } from '../merging/index.ts'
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
} from '../testing/import-plan.test-helpers.ts'
import { planOf, resolutionOf, resolvedOf } from '../testing/resolve-plan.test-helpers.ts'
import {
  type PossibleMerge,
  possibleMergeInto,
  possibleMergeIntoPicked,
  possibleMergesOf,
  possibleMergesOfRecord,
  resourceEditStartsFrom,
  suggestedDifferencesOf,
} from './possible-merges.ts'

/**
 * Covers an entry's possible merge into a record it could merge into, with
 * what has accumulated into that record when the entry's record's turn
 * comes applied: for one pair, and for every entry's existing records at once
 * against the same possible merges built with no walk in merge order. Also
 * the lookups over the possible merges.
 */

/** The possible merge of `copy`'s record in `plan` into `picked`, a record the reviewer picks. */
const possibleMergeOfCopy = (
  plan: ImportPlan.Type,
  copy: PlacedResource.Type,
  picked: FhirResourceWithId
): PossibleMerge =>
  Option.getOrThrow(possibleMergeIntoPicked(plan, PlacedResource.recordKeyOf(copy), picked))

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
      [PlacedResource.recordKeyOf(first), [candidate(sharedStored, 'certain', 'identifier')]],
      [PlacedResource.recordKeyOf(second), [candidate(sharedStored, 'certain', 'identifier')]],
    ])
  )

describe('possibleMergeIntoPicked', () => {
  it('should give a field that fills a gap and one that overwrites for the entry’s own suggested target, beside the two records compared', () => {
    // Arrange
    const tyra = copyOf(
      detached(tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' })),
      'tyra'
    )
    const plan = planOf(
      [tyra],
      serverHolding([
        [PlacedResource.recordKeyOf(tyra), [candidate(storedTyra, 'certain', 'identifier')]],
      ])
    )

    // Act
    const possibleMerge = possibleMergeOfCopy(plan, tyra, storedTyra)

    // Assert
    expect(possibleMerge).toEqual({
      existing: storedTyra,
      knownBy: ExistingRecord.ChosenByReviewer(),
      existingWithContributionsApplied: storedTyra,
      differences: [
        Difference.Overwrites({ field: 'birthDate' }),
        Difference.FillsGap({ field: 'gender' }),
      ],
    })
  })

  it('should compare against an existing record that is not the entry’s current choice', () => {
    // Arrange
    const tyra = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra')
    const plan = planOf([tyra])
    const otherTyra = stored({ ...tyraWire('other'), id: 'p-9' })

    // Act
    const { differences } = possibleMergeOfCopy(plan, tyra, otherTyra)

    // Assert
    expect({
      choice: plan.entries[0]?.suggestion.choice,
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
      [PlacedResource.recordKeyOf(first)],
      RecordChoice.DontAdd()
    )

    // Act
    const [afterMerge, afterDontAdd] = [plan, withFirstNotAdded].map(
      (reviewed) => possibleMergeOfCopy(reviewed, second, sharedStored).differences
    )

    // Assert
    expect({ afterMerge, afterDontAdd }).toEqual({
      afterMerge: [Difference.Overwrites({ field: 'gender' })],
      afterDontAdd: [Difference.FillsGap({ field: 'gender' })],
    })
  })

  it('should compare an edited entry by its edit', () => {
    // Arrange
    const tyra = copyOf(detached(tyraWire('tyra')), 'tyra')
    const edit = detached(tyraWire('tyra', { birthDate: '1990-01-03' }))
    const plan = ImportPlan.setEdit(
      planOf(
        [tyra],
        serverHolding([
          [PlacedResource.recordKeyOf(tyra), [candidate(storedTyra, 'certain', 'identifier')]],
        ])
      ),
      PlacedResource.recordKeyOf(tyra),
      Option.some(edit)
    )

    // Act
    const { differences } = possibleMergeOfCopy(plan, tyra, storedTyra)

    // Assert
    expect(differences).toEqual([Difference.Overwrites({ field: 'birthDate' })])
  })

  it('should compare an edited entry by its own resource against an existing record it does not merge into, since merging there removes the edit', () => {
    // Arrange — Tyra, suggested a merge into her stored record, edited to another birth date
    const tyra = copyOf(detached(tyraWire('tyra')), 'tyra')
    const key = PlacedResource.recordKeyOf(tyra)
    const unedited = planOf(
      [tyra],
      serverHolding([[key, [candidate(storedTyra, 'certain', 'identifier')]]])
    )
    const edited = ImportPlan.setEdit(
      unedited,
      key,
      Option.some(detached(tyraWire('tyra', { birthDate: '1990-01-03' })))
    )
    const otherTyra = stored({ ...tyraWire('other'), id: 'p-9' })

    // Act
    const [editedDifferences, uneditedDifferences] = [edited, unedited].map(
      (plan) => possibleMergeOfCopy(plan, tyra, otherTyra).differences
    )

    // Assert
    expect(editedDifferences).toEqual(uneditedDifferences)
  })

  it('should give nothing for a record the plan holds no entry for', () => {
    // Arrange
    const plan = planOf([first])

    // Act
    const possibleMerge = possibleMergeIntoPicked(
      plan,
      PlacedResource.recordKeyOf(second),
      storedTyra
    )

    // Assert
    expect(possibleMerge).toEqual(Option.none())
  })

  it('should never let a record see its own merge or a later record’s', () => {
    // Arrange
    const plan = ImportPlan.choose(
      twoRecordsIntoOne(),
      [PlacedResource.recordKeyOf(second)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedStored,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { existingWithContributionsApplied, differences } = possibleMergeOfCopy(
      plan,
      first,
      sharedStored
    )

    // Assert
    expect({ existingWithContributionsApplied, differences }).toEqual({
      existingWithContributionsApplied: sharedStored,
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
        PlacedResource.recordKeyOf(placeholderTyra),
        [
          candidate(sharedStored, 'certain', 'identifier'),
          candidate(stored({ ...tyraWire('tyra'), id: 'p-2' }), 'probable', 'name'),
        ],
      ],
      [PlacedResource.recordKeyOf(first), [candidate(sharedStored, 'certain', 'identifier')]],
      [PlacedResource.recordKeyOf(second), [candidate(sharedStored, 'certain', 'identifier')]],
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

/** One entry's review: a choice or none, and an edit stating another gender or none. */
const reviewArbitrary = fc.record({
  choice: fc.option(anyChoiceArbitrary, { nil: null }),
  isEdited: fc.boolean(),
})

/** {@link fourRecords} with each entry reviewed: its choice made and, when edited, its gender edited. */
const reviewedPlanArbitrary: fc.Arbitrary<ImportPlan.Type> = fc
  .array(reviewArbitrary, { minLength: 4, maxLength: 4 })
  .map((reviews) => {
    const suggested = fourRecords()
    return suggested.entries.reduce((reviewed, entry, index) => {
      const review = reviews[index]
      if (review === undefined) return reviewed
      const chosen =
        review.choice === null
          ? reviewed
          : ImportPlan.choose(reviewed, [entry.record.key], review.choice)
      return review.isEdited
        ? ImportPlan.setEdit(
            chosen,
            entry.record.key,
            Option.some(detached({ ...tyraWire('edited'), gender: 'other' }))
          )
        : chosen
    }, suggested)
  })

/** `mergeSequencesByExistingRecord` with what `entry`'s record contributes, bringing the entry's resource as reviewed. */
const withContributionOfReviewed = (
  mergeSequencesByExistingRecord: MergeSequencesByExistingRecord.Type,
  entry: PlanEntry.Type
): MergeSequencesByExistingRecord.Type =>
  Option.match(Contribution.fromEntryIfMerge(entry, PlanEntry.reviewedResourceOf(entry)), {
    onNone: () => mergeSequencesByExistingRecord,
    onSome: (contribution) =>
      MergeSequencesByExistingRecord.withContribution(mergeSequencesByExistingRecord, contribution),
  })

/**
 * The possible merge of `entry` into `existingRecord` built with no walk in
 * merge order: the entries before it in merge order taken from the plan sorted
 * whole (`IncomingRecord.inMergeOrder`, `Arr.takeWhile`), their
 * contributions added one after another as reviewed
 * (`MergeSequencesByExistingRecord.withContribution`), and the equivalent literal references made of
 * the entries again. The entry brings its edit only to the merge it
 * already makes.
 */
const possibleMergeBuiltWhole = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type,
  { resource: existing, knownBy }: ExistingRecord.Type
): PossibleMerge => {
  const entriesBefore = Arr.takeWhile(
    IncomingRecord.inMergeOrder(plan.entries, ({ record }) => record),
    ({ record }) => !Equal.equals(record.key, entry.record.key)
  )
  // The edit only for a merge into the existing record the entry already
  // merges into: a merge anywhere else removes it.
  const mergesIntoExisting = Option.exists(
    PlanEntry.effectiveChoice(entry),
    (choice) =>
      RecordChoice.is('MergeIntoExistingRecord')(choice) &&
      sameStoredResource(choice.existing, existing)
  )
  const incoming = mergesIntoExisting
    ? PlanEntry.reviewedResourceOf(entry)
    : IncomingRecord.resourceOf(entry.record)
  const existingWithContributionsApplied = MergeSequencesByExistingRecord.applyTo(
    Arr.reduce(entriesBefore, MergeSequencesByExistingRecord.empty, withContributionOfReviewed),
    existing
  )
  return {
    existing,
    knownBy,
    existingWithContributionsApplied,
    differences: differencesOf(
      incoming,
      existingWithContributionsApplied,
      EquivalentLiteralReferences.make(plan.entries)
    ),
  }
}

describe('possibleMergesOf', () => {
  it('should give every entry and existing record its possible merge with what has accumulated into the existing record at its turn applied, and nothing for an entry with no existing record', () => {
    fc.assert(
      fc.property(reviewedPlanArbitrary, (plan) => {
        const possibleMerges = possibleMergesOf(plan)
        expect(plan.entries.map(({ record }) => HashMap.get(possibleMerges, record.key))).toEqual(
          plan.entries.map((entry) =>
            Option.map(
              Option.liftPredicate(PlanEntry.existingRecordsOf(entry), Arr.isNonEmptyReadonlyArray),
              (existingRecords) =>
                existingRecords.map((existingRecord) =>
                  possibleMergeBuiltWhole(plan, entry, existingRecord)
                )
            )
          )
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should give an entry the same possible merge, the same objects, after a choice that leaves what has accumulated into existing at its turn as it was', () => {
    // Arrange — `first` merges into another stored Tyra, so what has accumulated at `second`’s turn goes to another record
    const otherStored = stored({ ...tyraWire('other'), id: 'p-9' })
    const firstKey = PlacedResource.recordKeyOf(first)
    const secondKey = PlacedResource.recordKeyOf(second)
    const plan = ImportPlan.choose(
      fourRecords(),
      [firstKey],
      RecordChoice.MergeIntoExistingRecord({
        existing: otherStored,
        fieldsTaken: HashSet.make('gender'),
      })
    )
    const before = possibleMergesOf(plan)
    const chosen = ImportPlan.choose(
      plan,
      [PlacedResource.recordKeyOf(unmatchedPrescription)],
      RecordChoice.DontAdd()
    )

    // Act
    const after = possibleMergesOf(chosen)

    // Assert
    /** The possible merges of the entries of `first` and `second` into shared Tyra. */
    const intoSharedOf = (possibleMerges: typeof before): readonly PossibleMerge[] =>
      [firstKey, secondKey].flatMap((key) =>
        Option.getOrThrow(HashMap.get(possibleMerges, key)).filter(
          ({ existing }) => existing === sharedStored
        )
      )
    expect(
      Arr.zipWith(intoSharedOf(before), intoSharedOf(after), (earlier, later) => ({
        existingWithContributionsApplied:
          earlier.existingWithContributionsApplied === later.existingWithContributionsApplied,
        differences: earlier.differences === later.differences,
        differing: later.differences.length,
      }))
    ).toEqual([
      {
        existingWithContributionsApplied: true,
        differences: true,
        differing: 1,
      },
      {
        existingWithContributionsApplied: true,
        differences: true,
        differing: 1,
      },
    ])
  })

  it('should give an entry with nothing accumulated into existing equal possible merges after a choice, and the later of two records into one existing record new ones after every choice', () => {
    // Arrange — `first` and `second` both merge into shared Tyra, `first` ahead
    const plan = fourRecords()
    const firstKey = PlacedResource.recordKeyOf(first)
    const secondKey = PlacedResource.recordKeyOf(second)
    const before = possibleMergesOf(plan)

    // Act
    const afterUnrelated = possibleMergesOf(
      ImportPlan.choose(
        plan,
        [PlacedResource.recordKeyOf(unmatchedPrescription)],
        RecordChoice.DontAdd()
      )
    )
    const afterFirstNotAdded = possibleMergesOf(
      ImportPlan.choose(plan, [firstKey], RecordChoice.DontAdd())
    )

    // Assert — `second` has `first`'s contribution applied to shared Tyra again on
    // every review, as a new resource: its possible merges are never stale, only new
    /** Whether `key`'s possible merges in `possibleMerges` equal those before. */
    const equalBefore = (possibleMerges: typeof before, key: typeof firstKey): boolean =>
      Equal.equals(possibleMergesOfRecord(before, key), possibleMergesOfRecord(possibleMerges, key))
    expect({
      afterUnrelated: [
        equalBefore(afterUnrelated, firstKey),
        equalBefore(afterUnrelated, secondKey),
      ],
      afterFirstNotAdded: equalBefore(afterFirstNotAdded, secondKey),
    }).toEqual({ afterUnrelated: [true, false], afterFirstNotAdded: false })
  })

  it('should measure the later of two records into one existing record after the earlier one’s merge', () => {
    // Arrange
    const plan = twoRecordsIntoOne()

    // Act
    const possibleMerges = possibleMergesOf(plan)

    // Assert
    expect(
      [first, second].map((copy) =>
        HashMap.get(possibleMerges, PlacedResource.recordKeyOf(copy)).pipe(
          Option.map((merges) => merges.map(({ differences }) => differences))
        )
      )
    ).toEqual([
      Option.some([[Difference.FillsGap({ field: 'gender' })]]),
      Option.some([[Difference.Overwrites({ field: 'gender' })]]),
    ])
  })
})

/** Tyra from `a.har`, stating her gender and a phone number. */
const tyraWithPhone = copyOf(
  detached(
    tyraWire('tyra', { gender: 'female', telecom: [{ system: 'phone', value: '555-0199' }] })
  ),
  'tyra'
)

/** A stored Tyra with another phone number and no gender. */
const storedWithPhone = stored({
  ...tyraWire('tyra', { telecom: [{ system: 'phone', value: '555-0100' }] }),
  id: 's-1',
})

/** A stored Tyra with nothing but her name and birth date. */
const storedBare = stored({ ...tyraWire('tyra'), id: 's-2' })

/** A stored Tyra stating her gender as {@link tyraWithPhone} does, which no search finds. */
const storedPicked = stored({ ...tyraWire('tyra', { gender: 'female' }), id: 's-3' })

/** The plan of `tyraWithPhone` alone, matched by name, as probable, to each of `lookAlikes`. */
const planOfTyraMatchedByName = (...lookAlikes: readonly FhirResourceWithId[]): ImportPlan.Type =>
  planOf(
    [tyraWithPhone],
    serverHolding([
      [
        PlacedResource.recordKeyOf(tyraWithPhone),
        lookAlikes.map((lookAlike) => candidate(lookAlike, 'probable', 'name')),
      ],
    ])
  )

describe('possibleMergesOfRecord', () => {
  it('should give a record that does not need a decision its possible merges too', () => {
    // Arrange
    const plan = planOfTyraMatchedByName(storedWithPhone)
    const key = PlacedResource.recordKeyOf(tyraWithPhone)

    // Act
    const possibleMerges = possibleMergesOfRecord(possibleMergesOf(plan), key)

    // Assert
    expect({
      needsDecision: plan.entries.map(PlanEntry.needsDecision),
      differences: possibleMerges.map(({ differences }) => differences),
    }).toEqual({
      needsDecision: [false],
      differences: [
        [Difference.FillsGap({ field: 'gender' }), Difference.Overwrites({ field: 'telecom' })],
      ],
    })
  })

  it('should give no possible merge for a record with no existing record, the same empty list each time', () => {
    // Arrange
    const plan = planOf([tyraWithPhone])
    const key = PlacedResource.recordKeyOf(tyraWithPhone)

    // Act
    const possibleMerges = possibleMergesOf(plan)
    const firstAnswer = possibleMergesOfRecord(possibleMerges, key)
    const secondAnswer = possibleMergesOfRecord(possibleMerges, key)

    // Assert
    expect({
      isAbsent: !HashMap.has(possibleMerges, key),
      ofRecord: firstAnswer,
      isSameList: firstAnswer === secondAnswer,
    }).toEqual({ isAbsent: true, ofRecord: [], isSameList: true })
  })
})

describe('possibleMergeInto', () => {
  it('should find the possible merge into a server record, and none for a server record that is not one', () => {
    // Arrange
    const possibleMerges = possibleMergesOf(planOfTyraMatchedByName(storedWithPhone))
    const key = PlacedResource.recordKeyOf(tyraWithPhone)

    // Act
    const intoWithPhone = possibleMergeInto(possibleMerges, key, storedWithPhone)
    const intoBare = possibleMergeInto(possibleMerges, key, storedBare)

    // Assert
    expect({
      intoWithPhone: Option.map(intoWithPhone, ({ existing }) => existing),
      intoBare,
    }).toEqual({ intoWithPhone: Option.some(storedWithPhone), intoBare: Option.none() })
  })

  it('should compare the second of two records into one existing record with the first one’s contribution applied', () => {
    // Arrange
    const tyraFromB = copyOf(
      detached(tyraWire('tb-42', { gender: 'female' }, OTHER_SOURCE)),
      'tyra',
      'b.har'
    )
    const plan = planOf(
      [tyraWithPhone, tyraFromB],
      serverHolding(
        [tyraWithPhone, tyraFromB].map((copy) => [
          PlacedResource.recordKeyOf(copy),
          [candidate(storedBare, 'probable', 'name')],
        ])
      )
    )
    /** The second record's differences from `storedBare`, once the first merges into it by `firstChoice`. */
    const secondDifferencesAfter = (firstChoice: RecordChoice.Type): unknown =>
      Option.map(
        possibleMergeInto(
          possibleMergesOf(
            ImportPlan.choose(plan, [PlacedResource.recordKeyOf(tyraWithPhone)], firstChoice)
          ),
          PlacedResource.recordKeyOf(tyraFromB),
          storedBare
        ),
        ({ differences }) => differences
      )

    // Act
    const [afterLink, afterTakingGender] = [
      RecordChoice.mergeTakingNoField(storedBare),
      RecordChoice.mergeTakingEveryField(storedBare, [Difference.FillsGap({ field: 'gender' })]),
    ].map(secondDifferencesAfter)

    // Assert
    expect({ afterLink, afterTakingGender }).toEqual({
      afterLink: Option.some([Difference.FillsGap({ field: 'gender' })]),
      afterTakingGender: Option.some([]),
    })
  })
})

describe('possibleMergeIntoPicked, a server record the reviewer chose', () => {
  it('should give the differences from a server record no search found that the reviewer chose', () => {
    // Arrange — two server Tyras found by identifier leave her undecided; the reviewer picks a third
    const key = PlacedResource.recordKeyOf(tyraWithPhone)
    const plan = ImportPlan.choose(
      planOf(
        [tyraWithPhone],
        serverHolding([
          [
            key,
            [
              candidate(storedWithPhone, 'certain', 'identifier'),
              candidate(storedBare, 'certain', 'identifier'),
            ],
          ],
        ])
      ),
      [key],
      RecordChoice.mergeTakingNoField(storedPicked)
    )

    // Act
    const possibleMerge = possibleMergeIntoPicked(plan, key, storedPicked)

    // Assert
    expect({
      knownBy: Option.map(
        possibleMergeInto(possibleMergesOf(plan), key, storedPicked),
        ({ knownBy }) => knownBy
      ),
      differences: Option.map(possibleMerge, ({ differences }) => differences),
    }).toEqual({
      knownBy: Option.some(ExistingRecord.ChosenByReviewer()),
      differences: Option.some([Difference.FillsGap({ field: 'telecom' })]),
    })
  })
})

describe('suggestedDifferencesOf', () => {
  it('should give the differences of the merge an entry’s suggestion makes, and one shared empty list for entries suggested no merge', () => {
    // Arrange — Tyra is found by identifier and suggested a merge; two prescriptions match nothing
    const tyra = copyOf(
      detached(tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' })),
      'tyra'
    )
    const prescriptions = [
      copyOf(detached(prescriptionWire('rx-1', { system: SOURCE, value: 'dr-1' })), 'rx-1'),
      copyOf(detached(prescriptionWire('rx-2', { system: SOURCE, value: 'dr-1' })), 'rx-2'),
    ]
    const plan = planOf(
      [tyra, ...prescriptions],
      serverHolding([
        [PlacedResource.recordKeyOf(tyra), [candidate(storedTyra, 'certain', 'identifier')]],
      ])
    )
    const possibleMerges = possibleMergesOf(plan)
    const differencesOfCopy = (copy: PlacedResource.Type): readonly Difference.Type[] =>
      suggestedDifferencesOf(
        possibleMerges,
        Option.getOrThrow(
          Arr.findFirst(plan.entries, ({ record }) =>
            Equal.equals(record.key, PlacedResource.recordKeyOf(copy))
          )
        )
      )

    // Act
    const [tyraDifferences, ...prescriptionDifferences] = [tyra, ...prescriptions].map(
      differencesOfCopy
    )

    // Assert
    expect({
      tyraDifferences,
      prescriptionDifferences,
      isOneSharedList: prescriptionDifferences[0] === prescriptionDifferences[1],
    }).toEqual({
      tyraDifferences: [
        Difference.Overwrites({ field: 'birthDate' }),
        Difference.FillsGap({ field: 'gender' }),
      ],
      prescriptionDifferences: [[], []],
      isOneSharedList: true,
    })
  })
})

/** Tyra stored with a phone number the import does not carry, and no gender. */
const storedTyraWithPhone = stored({
  ...tyraWire('tyra', { telecom: [{ system: 'phone', value: '555-0100' }] }),
  id: 'p-1',
})

/** Tyra from `a.har`, stating her gender, found by identifier as `storedTyraWithPhone`. */
const tyraWithGender = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra')

/** The plan of `tyraWithGender` alone, found by identifier as `storedTyraWithPhone`. */
const planOfTyraWithGender = (): ImportPlan.Type =>
  planOf(
    [tyraWithGender],
    serverHolding([
      [
        PlacedResource.recordKeyOf(tyraWithGender),
        [candidate(storedTyraWithPhone, 'certain', 'identifier')],
      ],
    ])
  )

/** The entry of `copy`'s record in `plan`. */
const entryOf = (plan: ImportPlan.Type, copy: PlacedResource.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, PlacedResource.recordKeyOf(copy)))

describe('resourceEditStartsFrom', () => {
  it('should start an edit of a merge from what the merge writes: the existing record with the fields taken, under its id', () => {
    // Arrange
    const plan = ImportPlan.choose(
      planOfTyraWithGender(),
      [PlacedResource.recordKeyOf(tyraWithGender)],
      RecordChoice.MergeIntoExistingRecord({
        existing: storedTyraWithPhone,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const start = resourceEditStartsFrom(possibleMergesOf(plan), entryOf(plan, tyraWithGender))

    // Assert
    expect(start).toEqual(
      stored({
        ...tyraWire('tyra', {
          gender: 'female',
          telecom: [{ system: 'phone', value: '555-0100' }],
        }),
        id: 'p-1',
      })
    )
  })

  it('should start an edit of the later of two records into one existing record from it with the earlier one’s contribution applied', () => {
    // Arrange
    const plan = ImportPlan.choose(
      twoRecordsIntoOne(),
      [PlacedResource.recordKeyOf(first)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedStored,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const start = resourceEditStartsFrom(possibleMergesOf(plan), entryOf(plan, second))

    // Assert
    expect(start).toEqual({ ...sharedStored, gender: 'female' })
  })

  it('should start an edit of a record saved as new from its resource, which has no id', () => {
    // Arrange
    const plan = planOf([tyraWithGender])

    // Act
    const start = resourceEditStartsFrom(possibleMergesOf(plan), entryOf(plan, tyraWithGender))

    // Assert
    expect(start).toEqual(IncomingRecord.resourceOf(entryOf(plan, tyraWithGender).record))
  })

  it('should start an edit of an edited record from its edit', () => {
    // Arrange
    const edit = stored({ ...tyraWire('tyra', { gender: 'other' }), id: 'p-1' })
    const plan = ImportPlan.setEdit(
      planOfTyraWithGender(),
      PlacedResource.recordKeyOf(tyraWithGender),
      Option.some(edit)
    )

    // Act
    const start = resourceEditStartsFrom(possibleMergesOf(plan), entryOf(plan, tyraWithGender))

    // Assert
    expect(start).toBe(edit)
  })

  it('should keep a field only the existing record holds when an edit of a merge, made from where it starts, is written', () => {
    // Arrange
    const startWire = {
      ...tyraWire('tyra', {
        gender: 'female',
        telecom: [{ system: 'phone', value: '555-0100' }],
      }),
      id: 'p-1',
    }
    const editWire = { ...startWire, birthDate: '1990-01-03' }
    const plan = planOfTyraWithGender()
    const start = resourceEditStartsFrom(possibleMergesOf(plan), entryOf(plan, tyraWithGender))
    const edited = ImportPlan.setEdit(
      plan,
      PlacedResource.recordKeyOf(tyraWithGender),
      Option.some(stored(editWire))
    )

    // Act
    const { written } = resolvedOf(resolutionOf(edited), tyraWithGender)

    // Assert
    expect({ start, written }).toEqual({
      start: stored(startWire),
      written: Option.some(stored(editWire)),
    })
  })
})
