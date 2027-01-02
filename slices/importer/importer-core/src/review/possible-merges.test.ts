import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Equal, FastCheck as fc, HashMap, HashSet, Option, pipe } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { differencesOf } from '../domain/differences/differences-of.ts'
import * as EquivalentLiteralReferences from '../domain/differences/equivalent-literal-references.ts'
import {
  Contribution,
  Difference,
  ExistingRecord,
  ImportPlan,
  IncomingRecord,
  IncomingResource,
  type FileSetRecord,
  MergeSequence,
  PlanEntry,
  RecordChoice,
  RecordReviewed,
  RecordKeyed,
} from '../domain/index.ts'
import { MergeSequencesByExistingRecord } from '../merging/index.ts'
import {
  recordsWithMatchesOf,
  exactMatches,
  fuzzyMatches,
  fileSetRecordOf,
  detached,
  serverHolding,
  OTHER_SOURCE,
  prescriptionWire,
  SOURCE,
  stored,
  tyraA,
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
} from './possible-merges.ts'
import * as PlanResolution from './resolve/plan-resolution.ts'

/**
 * Covers an entry's possible merge into a record it could merge into, with
 * what has accumulated into that record when the entry's record's turn
 * comes applied: for one pair, and for every entry's existing records at once
 * against the same possible merges built with no walk in merge order. Also
 * the lookups over the possible merges.
 */

/** The possible merge of `fileSetRecord`'s record in `plan` into `picked`, a record the reviewer picks. */
const possibleMergeOfFileSetRecord = (
  plan: ImportPlan.Type,
  fileSetRecord: FileSetRecord.Type,
  picked: FhirResourceWithId
): PossibleMerge =>
  Option.getOrThrow(possibleMergeIntoPicked(plan, RecordKeyed.keyOf(fileSetRecord), picked))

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
const first = fileSetRecordOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'a.har')

/** Tyra from `b.pdf`, keyed in the other source and stating her gender as male. */
const second = fileSetRecordOf(
  detached(tyraWire('tyra-at-other', { gender: 'male' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf'
)

/** The plan of `first` and `second`, both found by identifier as `sharedStored`. */
const twoRecordsIntoOne = (): ImportPlan.Type =>
  planOf(
    [first, second],
    serverHolding([
      [RecordKeyed.keyOf(first), exactMatches(sharedStored)],
      [RecordKeyed.keyOf(second), exactMatches(sharedStored)],
    ])
  )

describe('possibleMergeIntoPicked', () => {
  it('should give a field that fills a gap and one that overwrites for the entry’s own suggested target, beside the two records compared', () => {
    // Arrange
    const tyra = fileSetRecordOf(
      detached(tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' })),
      'tyra'
    )
    const plan = planOf(
      [tyra],
      serverHolding([[RecordKeyed.keyOf(tyra), exactMatches(storedTyra)]])
    )

    // Act
    const possibleMerge = possibleMergeOfFileSetRecord(plan, tyra, storedTyra)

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
    const tyra = fileSetRecordOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra')
    const plan = planOf([tyra])
    const otherTyra = stored({ ...tyraWire('other'), id: 'p-9' })

    // Act
    const { differences } = possibleMergeOfFileSetRecord(plan, tyra, otherTyra)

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
      [RecordKeyed.keyOf(first)],
      RecordChoice.DontAdd()
    )

    // Act
    const [afterMerge, afterDontAdd] = [plan, withFirstNotAdded].map(
      (reviewed) => possibleMergeOfFileSetRecord(reviewed, second, sharedStored).differences
    )

    // Assert
    expect({ afterMerge, afterDontAdd }).toEqual({
      afterMerge: [Difference.Overwrites({ field: 'gender' })],
      afterDontAdd: [Difference.FillsGap({ field: 'gender' })],
    })
  })

  it('should compare an edited entry by its edit', () => {
    // Arrange
    const tyra = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra')
    const edit = detached(tyraWire('tyra', { birthDate: '1990-01-03' }))
    const plan = ImportPlan.setEdit(
      planOf([tyra], serverHolding([[RecordKeyed.keyOf(tyra), exactMatches(storedTyra)]])),
      RecordKeyed.keyOf(tyra),
      Option.some(edit)
    )

    // Act
    const { differences } = possibleMergeOfFileSetRecord(plan, tyra, storedTyra)

    // Assert
    expect(differences).toEqual([Difference.Overwrites({ field: 'birthDate' })])
  })

  it('should compare an edited entry by its own resource against an existing record it does not merge into, since merging there removes the edit', () => {
    // Arrange — Tyra, suggested a merge into her stored record, edited to another birth date
    const tyra = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra')
    const key = RecordKeyed.keyOf(tyra)
    const unedited = planOf([tyra], serverHolding([[key, exactMatches(storedTyra)]]))
    const edited = ImportPlan.setEdit(
      unedited,
      key,
      Option.some(detached(tyraWire('tyra', { birthDate: '1990-01-03' })))
    )
    const otherTyra = stored({ ...tyraWire('other'), id: 'p-9' })

    // Act
    const [editedDifferences, uneditedDifferences] = [edited, unedited].map(
      (plan) => possibleMergeOfFileSetRecord(plan, tyra, otherTyra).differences
    )

    // Assert
    expect(editedDifferences).toEqual(uneditedDifferences)
  })

  it('should resolve a record whose choice element the server record states in another form, that form standing until the file’s is taken', () => {
    // Arrange
    const tyra = fileSetRecordOf(
      detached(tyraWire('tyra', { deceasedDateTime: '2020-01-01' })),
      'tyra'
    )
    const storedAlive = stored({ ...tyraWire('tyra'), deceasedBoolean: false, id: 'p-1' })
    const plan = planOf(
      [tyra],
      serverHolding([[RecordKeyed.keyOf(tyra), exactMatches(storedAlive)]])
    )
    const deceasedWrittenBy = (decided: ImportPlan.Type): object | null =>
      PlanResolution.writtenOf(resolvedOf(resolutionOf(decided), tyra)).pipe(
        Option.map((written) =>
          written.resourceType === 'Patient'
            ? { boolean: written.deceasedBoolean, hasDateTime: written.deceasedDateTime !== null }
            : null
        ),
        Option.getOrNull
      )

    // Act
    const taken = ImportPlan.choose(
      plan,
      [RecordKeyed.keyOf(tyra)],
      RecordChoice.MergeIntoExistingRecord({
        existing: storedAlive,
        fieldsTaken: HashSet.make('deceasedDateTime'),
      })
    )

    // Assert — as suggested nothing is written: the server record stands as it is
    expect([deceasedWrittenBy(plan), deceasedWrittenBy(taken)]).toEqual([
      null,
      { boolean: null, hasDateTime: true },
    ])
  })

  it('should give nothing for a record the plan holds no entry for', () => {
    // Arrange
    const plan = planOf([first])

    // Act
    const possibleMerge = possibleMergeIntoPicked(plan, RecordKeyed.keyOf(second), storedTyra)

    // Assert
    expect(possibleMerge).toEqual(Option.none())
  })

  it('should never let a record see its own merge or a later record’s', () => {
    // Arrange
    const plan = ImportPlan.choose(
      twoRecordsIntoOne(),
      [RecordKeyed.keyOf(second)],
      RecordChoice.MergeIntoExistingRecord({
        existing: sharedStored,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { existingWithContributionsApplied, differences } = possibleMergeOfFileSetRecord(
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

/** Tyra as the implied record a reference names, keyed in the source of `first` and stating her birth date otherwise; last in merge order. */
const impliedTyra = fileSetRecordOf(
  detached(tyraWire('tyra-implied', { birthDate: '1990-01-05' })),
  'tyra#placeholder',
  'a.har',
  { isImplied: true }
)

/** A prescription nothing on the server is found for. */
const unmatchedPrescription = fileSetRecordOf(
  detached(prescriptionWire('rx-1', { system: SOURCE, value: 'dr-1' })),
  'rx-1'
)

/** The plan of Tyra's implied record, `first`, a prescription and `second`: `first` and `second` found exactly as `sharedStored`, the implied record by name as `sharedStored`, probable, and another stored Tyra, possible. */
const fourRecords = (): ImportPlan.Type =>
  planOf(
    [impliedTyra, first, unmatchedPrescription, second],
    serverHolding([
      [
        RecordKeyed.keyOf(impliedTyra),
        fuzzyMatches(
          [sharedStored, 'probable'],
          [stored({ ...tyraWire('tyra'), id: 'p-2' }), 'possible']
        ),
      ],
      [RecordKeyed.keyOf(first), exactMatches(sharedStored)],
      [RecordKeyed.keyOf(second), exactMatches(sharedStored)],
    ])
  )

/**
 * A choice a reviewer can make of any record: a merge into the shared Tyra,
 * as either object the server gave for her, or into another, with any
 * fields taken.
 */
const anyChoiceArbitrary: fc.Arbitrary<RecordChoice.Type> = fc.oneof(
  fc.constant(RecordChoice.SaveAsNewRecord()),
  fc.constant(RecordChoice.DontAdd()),
  fc
    .record({
      existing: fc.constantFrom(
        sharedStored,
        storedTyra,
        stored({ ...tyraWire('other'), id: 'p-9' })
      ),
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
          : ImportPlan.choose(reviewed, [RecordKeyed.keyOf(entry)], review.choice)
      return review.isEdited
        ? ImportPlan.setEdit(
            chosen,
            RecordKeyed.keyOf(entry),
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
  Option.match(Contribution.fromEntryIfMerge(entry, RecordReviewed.reviewedResourceOf(entry)), {
    onNone: () => mergeSequencesByExistingRecord,
    onSome: (contribution) =>
      MergeSequencesByExistingRecord.withContribution(mergeSequencesByExistingRecord, contribution),
  })

/**
 * The possible merge of `entry` into `existingRecord` built with no walk in
 * merge order: the entries before it in merge order taken from the plan sorted
 * whole (`IncomingRecord.inMergeOrder`, `Arr.takeWhile`), their
 * contributions added one after another as reviewed
 * (`MergeSequencesByExistingRecord.withContribution`) and applied whole,
 * through no memo (`MergeSequence.existingWithContributionsApplied`), and
 * the equivalent literal references made of the entries again. The entry brings its edit only to the merge it
 * already makes.
 */
const possibleMergeBuiltWhole = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type,
  { resource: existing, knownBy }: ExistingRecord.Type
): PossibleMerge => {
  const entriesBefore = Arr.takeWhile(
    IncomingRecord.inMergeOrder(plan.entries),
    ({ record }) => !RecordKeyed.sameKey(record, entry)
  )
  // The edit only for a merge into the existing record the entry already
  // merges into: a merge anywhere else removes it.
  const mergesIntoExisting = Option.exists(
    RecordReviewed.effectiveChoiceOf(entry),
    (choice) =>
      RecordChoice.is('MergeIntoExistingRecord')(choice) &&
      sameStoredResource(choice.existing, existing)
  )
  const incoming = mergesIntoExisting
    ? RecordReviewed.reviewedResourceOf(entry)
    : IncomingResource.resourceOf(entry)
  const existingWithContributionsApplied = pipe(
    TextKeyedMap.get(
      Arr.reduce(entriesBefore, MergeSequencesByExistingRecord.empty, withContributionOfReviewed),
      existing
    ),
    Option.map(MergeSequence.existingWithContributionsApplied),
    Option.getOrElse(() => existing)
  )
  return {
    existing,
    knownBy,
    existingWithContributionsApplied,
    differences: differencesOf(
      incoming,
      existingWithContributionsApplied,
      EquivalentLiteralReferences.make(recordsWithMatchesOf(plan.entries))
    ),
  }
}

describe('possibleMergesOf', () => {
  /** The import's Tyra, matched by her number to a stored Patient born another day, and a weight of hers, matched by its number to a stored weight whose subject is `storedSubject`. */
  const planOfWeight = (storedSubject: object): ImportPlan.Type => {
    const weightWire = {
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'weight' }],
      status: 'final',
      code: { text: 'Weight' },
    }
    const weight = fileSetRecordOf(
      detached({ ...weightWire, subject: TYRA_BY_IDENTIFIER }),
      'weight'
    )
    return planOf(
      [tyraA, weight],
      serverHolding([
        [RecordKeyed.keyOf(tyraA), exactMatches(tyraBornAnotherDay)],
        [
          RecordKeyed.keyOf(weight),
          exactMatches(stored({ ...weightWire, id: 'o-1', subject: storedSubject })),
        ],
      ])
    )
  }
  const TYRA_BY_IDENTIFIER = { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } }
  const tyraBornAnotherDay = stored({ ...tyraWire('tyra', { birthDate: '1950-06-07' }), id: 'p-1' })

  it.each([
    ['the identifier both share', TYRA_BY_IDENTIFIER],
    [
      'a literal beside the identifier both share',
      { ...TYRA_BY_IDENTIFIER, reference: 'Patient/p-1' },
    ],
    ['a literal', { reference: 'Patient/p-1' }],
  ])(
    'should have the subject among the differences from a record of another patient, however alike the two references read: %s',
    (_, storedSubject) => {
      // Arrange
      const plan = planOfWeight(storedSubject)
      const [, weight] = plan.entries
      if (weight === undefined) throw new Error('Tyra and her weight')

      // Act
      const possibleMerges = HashMap.get(possibleMergesOf(plan), RecordKeyed.keyOf(weight))

      // Assert
      expect({
        reason: weight.suggestion.reason._tag,
        differences: Option.map(possibleMerges, (merges) =>
          merges.map(({ differences }) => differences)
        ),
      }).toEqual({
        reason: 'MatchNotCertain',
        differences: Option.some([[Difference.Overwrites({ field: 'subject' })]]),
      })
    }
  )

  it('should measure an edit of a merge into another patient’s record by what the edit says', () => {
    // Arrange — the merge chosen, then its status edited
    const plan = planOfWeight(TYRA_BY_IDENTIFIER)
    const [, weight] = plan.entries
    const [merge] = weight === undefined ? [] : PlanEntry.existingRecordsToMergeInto(weight)
    if (weight === undefined || merge === undefined) throw new Error('A weight, and its match')
    const key = RecordKeyed.keyOf(weight)
    const merged = ImportPlan.choose(plan, [key], RecordChoice.mergeTakingNoField(merge.resource))
    const edit = stored({
      resourceType: 'Observation',
      id: 'o-1',
      status: 'amended',
      code: { text: 'Weight' },
      subject: TYRA_BY_IDENTIFIER,
    })

    // Act
    const possibleMerges = HashMap.get(
      possibleMergesOf(ImportPlan.setEdit(merged, key, Option.some(edit))),
      key
    )

    // Assert
    expect(
      Option.map(possibleMerges, (merges) => merges.map(({ differences }) => differences))
    ).toEqual(Option.some([[Difference.Overwrites({ field: 'status' })]]))
  })

  it('should give every entry and existing record its possible merge with what has accumulated into the existing record at its turn applied, and nothing for an entry with no existing record', () => {
    fc.assert(
      fc.property(reviewedPlanArbitrary, (plan) => {
        const possibleMerges = possibleMergesOf(plan)
        expect(
          plan.entries.map(({ record }) => HashMap.get(possibleMerges, RecordKeyed.keyOf(record)))
        ).toEqual(
          plan.entries.map((entry) =>
            Option.map(
              Option.liftPredicate(
                PlanEntry.existingRecordsToMergeInto(entry),
                Arr.isNonEmptyReadonlyArray
              ),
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

  it('should give every plan of a review, one change after another, the possible merges built whole, though each plan shares the memos of the plan before', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ index: fc.nat({ max: 3 }), review: reviewArbitrary }), {
          minLength: 1,
          maxLength: 4,
        }),
        (changes) => {
          // Arrange
          const plans = Arr.scan(changes, fourRecords(), (plan, { index, review }) => {
            const key = RecordKeyed.keyOf(Option.getOrThrow(Arr.get(plan.entries, index)))
            const chosen =
              review.choice === null
                ? ImportPlan.reset(plan, [key])
                : ImportPlan.choose(plan, [key], review.choice)
            return ImportPlan.setEdit(
              chosen,
              key,
              review.isEdited
                ? Option.some(detached({ ...tyraWire('edited'), gender: 'other' }))
                : Option.none()
            )
          })

          // Act
          const possibleMergesOfEach = plans.map((plan) => possibleMergesOf(plan))

          // Assert
          expect(
            Arr.zipWith(plans, possibleMergesOfEach, (plan, possibleMerges) =>
              plan.entries.map(({ record }) =>
                HashMap.get(possibleMerges, RecordKeyed.keyOf(record))
              )
            )
          ).toEqual(
            plans.map((plan) =>
              plan.entries.map((entry) =>
                Option.map(
                  Option.liftPredicate(
                    PlanEntry.existingRecordsToMergeInto(entry),
                    Arr.isNonEmptyReadonlyArray
                  ),
                  (existingRecords) =>
                    existingRecords.map((existingRecord) =>
                      possibleMergeBuiltWhole(plan, entry, existingRecord)
                    )
                )
              )
            )
          )
        }
      ),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })

  it('should give an entry the same possible merge, the same objects, after a choice that leaves what has accumulated into existing at its turn as it was', () => {
    // Arrange — `first` merges into another stored Tyra, so what has accumulated at `second`’s turn goes to another record
    const otherStored = stored({ ...tyraWire('other'), id: 'p-9' })
    const firstKey = RecordKeyed.keyOf(first)
    const secondKey = RecordKeyed.keyOf(second)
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
      [RecordKeyed.keyOf(unmatchedPrescription)],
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

  it('should give equal possible merges after a choice to the later of two records into one existing record, as to one with nothing accumulated into existing, and new ones once the earlier record’s choice changes', () => {
    // Arrange — `first` and `second` both merge into shared Tyra, `first` ahead
    const plan = fourRecords()
    const firstKey = RecordKeyed.keyOf(first)
    const secondKey = RecordKeyed.keyOf(second)
    const before = possibleMergesOf(plan)

    // Act
    const afterUnrelated = possibleMergesOf(
      ImportPlan.choose(plan, [RecordKeyed.keyOf(unmatchedPrescription)], RecordChoice.DontAdd())
    )
    const afterFirstNotAdded = possibleMergesOf(
      ImportPlan.choose(plan, [firstKey], RecordChoice.DontAdd())
    )

    // Assert — `second` has `first`'s contribution applied to shared Tyra: the same
    // resource while `first`'s entry is the same, a new one once its choice changes
    /** Whether `key`'s possible merges in `possibleMerges` equal those before. */
    const equalBefore = (possibleMerges: typeof before, key: typeof firstKey): boolean =>
      Equal.equals(possibleMergesOfRecord(before, key), possibleMergesOfRecord(possibleMerges, key))
    expect({
      afterUnrelated: [
        equalBefore(afterUnrelated, firstKey),
        equalBefore(afterUnrelated, secondKey),
      ],
      afterFirstNotAdded: equalBefore(afterFirstNotAdded, secondKey),
    }).toEqual({ afterUnrelated: [true, true], afterFirstNotAdded: false })
  })

  it('should measure the later of two records into one existing record after the earlier one’s merge', () => {
    // Arrange
    const plan = twoRecordsIntoOne()

    // Act
    const possibleMerges = possibleMergesOf(plan)

    // Assert
    expect(
      [first, second].map((fileSetRecord) =>
        HashMap.get(possibleMerges, RecordKeyed.keyOf(fileSetRecord)).pipe(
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
const tyraWithPhone = fileSetRecordOf(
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

/** The plan of `tyraWithPhone` alone, fuzzy matched, as probable, to each of `fuzzyMatched`. */
const planOfTyraFuzzyMatched = (
  ...fuzzyMatched: Arr.NonEmptyReadonlyArray<FhirResourceWithId>
): ImportPlan.Type =>
  planOf(
    [tyraWithPhone],
    serverHolding([
      [
        RecordKeyed.keyOf(tyraWithPhone),
        fuzzyMatches(...Arr.map(fuzzyMatched, (resource) => [resource, 'probable'] as const)),
      ],
    ])
  )

describe('possibleMergesOfRecord', () => {
  it('should give a record that does not need a decision its possible merges too', () => {
    // Arrange
    const key = RecordKeyed.keyOf(tyraWithPhone)
    const plan = planOf([tyraWithPhone], serverHolding([[key, exactMatches(storedWithPhone)]]))

    // Act
    const possibleMerges = possibleMergesOfRecord(possibleMergesOf(plan), key)

    // Assert
    expect({
      needsDecision: plan.entries.map(RecordReviewed.isAskedOfReviewer),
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
    const key = RecordKeyed.keyOf(tyraWithPhone)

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
    const possibleMerges = possibleMergesOf(planOfTyraFuzzyMatched(storedWithPhone))
    const key = RecordKeyed.keyOf(tyraWithPhone)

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
    const tyraFromB = fileSetRecordOf(
      detached(tyraWire('tb-42', { gender: 'female' }, OTHER_SOURCE)),
      'tyra',
      'b.har'
    )
    const plan = planOf(
      [tyraWithPhone, tyraFromB],
      serverHolding(
        [tyraWithPhone, tyraFromB].map((fileSetRecord) => [
          RecordKeyed.keyOf(fileSetRecord),
          fuzzyMatches([storedBare, 'probable']),
        ])
      )
    )
    /** The second record's differences from `storedBare`, once the first merges into it by `firstChoice`. */
    const secondDifferencesAfter = (firstChoice: RecordChoice.Type): unknown =>
      Option.map(
        possibleMergeInto(
          possibleMergesOf(
            ImportPlan.choose(plan, [RecordKeyed.keyOf(tyraWithPhone)], firstChoice)
          ),
          RecordKeyed.keyOf(tyraFromB),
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
    const key = RecordKeyed.keyOf(tyraWithPhone)
    const plan = ImportPlan.choose(
      planOf([tyraWithPhone], serverHolding([[key, exactMatches(storedWithPhone, storedBare)]])),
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

/** Tyra stored with a phone number the import does not carry, and no gender. */
const storedTyraWithPhone = stored({
  ...tyraWire('tyra', { telecom: [{ system: 'phone', value: '555-0100' }] }),
  id: 'p-1',
})

/** Tyra from `a.har`, stating her gender, found by identifier as `storedTyraWithPhone`. */
const tyraWithGender = fileSetRecordOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra')

/** The plan of `tyraWithGender` alone, found by identifier as `storedTyraWithPhone`. */
const planOfTyraWithGender = (): ImportPlan.Type =>
  planOf(
    [tyraWithGender],
    serverHolding([[RecordKeyed.keyOf(tyraWithGender), exactMatches(storedTyraWithPhone)]])
  )

/** The entry of `fileSetRecord`'s record in `plan`. */
const entryOf = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, RecordKeyed.keyOf(fileSetRecord)))

describe('resourceEditStartsFrom', () => {
  it('should start an edit of a merge from what the merge writes: the existing record with the fields taken, under its id', () => {
    // Arrange
    const plan = ImportPlan.choose(
      planOfTyraWithGender(),
      [RecordKeyed.keyOf(tyraWithGender)],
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
      [RecordKeyed.keyOf(first)],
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
    expect(start).toEqual(IncomingResource.resourceOf(entryOf(plan, tyraWithGender).record))
  })

  it('should start an edit of an edited record from its edit', () => {
    // Arrange
    const edit = stored({ ...tyraWire('tyra', { gender: 'other' }), id: 'p-1' })
    const plan = ImportPlan.setEdit(
      planOfTyraWithGender(),
      RecordKeyed.keyOf(tyraWithGender),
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
      RecordKeyed.keyOf(tyraWithGender),
      Option.some(stored(editWire))
    )

    // Act
    const written = PlanResolution.writtenOf(resolvedOf(resolutionOf(edited), tyraWithGender))

    // Assert
    expect({ start, written }).toEqual({
      start: stored(startWire),
      written: Option.some(stored(editWire)),
    })
  })
})
