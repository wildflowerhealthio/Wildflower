import {
  Difference,
  differencesInPlan,
  ExistingRecord,
  type ImportPlan,
  possibleMergesOf,
  PlannedRecord,
  RecordChoice,
  MatchedRecord,
  Suggestion,
} from '@wildflowerhealthio/importer-core'
import { HashMap, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as MergeDifferences from './merge-differences.ts'
import {
  incomingRecordOf,
  needingDecision,
  planOfRecords,
  probableMatch,
  storedOf,
  tyraWire,
} from './plan.test-helpers.ts'

/** Tyra's Patient as `a.har` brings it, giving her a gender and a phone number. */
const tyra = incomingRecordOf(
  tyraWire({
    identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }],
    gender: 'female',
    telecom: [{ system: 'phone', value: '555-0199' }],
  }),
  'Patient/pat-7'
)

/** A stored Tyra with another phone number and no gender. */
const withPhone = storedOf({
  ...tyraWire({ telecom: [{ system: 'phone', value: '555-0100' }] }),
  id: 's-1',
})

/** A stored Tyra with nothing but her name and birth date. */
const bare = storedOf({ ...tyraWire(), id: 's-2' })

/** A stored Tyra no search found, chosen for her anyway. */
const picked = storedOf({ ...tyraWire({ gender: 'female' }), id: 's-3' })

/** A plan of `records`, nothing stored of any external reference. */
const planOf = (...records: readonly PlannedRecord.Type[]): ImportPlan.Type =>
  planOfRecords(records)

describe('possibleMergesOf', () => {
  it('compares a record that needs a decision with each record a search matched, then the one the reviewer chose', () => {
    // Arrange
    const planned = PlannedRecord.withChoice(
      needingDecision(tyra, [probableMatch(withPhone), probableMatch(bare)]),
      RecordChoice.mergeTakingNoField(picked)
    )
    const plan = planOf(planned)

    // Act
    const possibleMerges = MergeDifferences.possibleMergesOfRecord(possibleMergesOf(plan), tyra.key)

    // Assert
    expect(possibleMerges).toEqual([
      {
        existing: withPhone,
        knownBy: ExistingRecord.MatchedBySearch({ grade: 'probable', evidence: 'name' }),
        inPlan: Option.getOrThrow(differencesInPlan(plan, planned.record.key, withPhone)),
      },
      {
        existing: bare,
        knownBy: ExistingRecord.MatchedBySearch({ grade: 'probable', evidence: 'name' }),
        inPlan: Option.getOrThrow(differencesInPlan(plan, planned.record.key, bare)),
      },
      {
        existing: picked,
        knownBy: ExistingRecord.ChosenByReviewer(),
        inPlan: Option.getOrThrow(differencesInPlan(plan, planned.record.key, picked)),
      },
    ])
    expect(possibleMerges.map(({ inPlan }) => inPlan.differences)).toEqual([
      [Difference.FillsGap({ field: 'gender' }), Difference.Overwrites({ field: 'telecom' })],
      [Difference.FillsGap({ field: 'gender' }), Difference.FillsGap({ field: 'telecom' })],
      [Difference.FillsGap({ field: 'telecom' })],
    ])
  })

  it('compares a record that does not need a decision with its existing records too', () => {
    // Arrange
    const planned = PlannedRecord.make(
      MatchedRecord.make({
        record: tyra,
        candidates: [probableMatch(withPhone)],
        serverRecordUnderDerivedId: Option.none(),
      }),
      Suggestion.make(
        Option.some(RecordChoice.SaveAsNewRecord()),
        Suggestion.NameMatchNotReferenced()
      )
    )

    // Act
    const possibleMerges = possibleMergesOf(planOf(planned))

    // Assert
    expect(
      MergeDifferences.possibleMergesOfRecord(possibleMerges, tyra.key).map(
        ({ inPlan }) => inPlan.differences
      )
    ).toEqual([
      [Difference.FillsGap({ field: 'gender' }), Difference.Overwrites({ field: 'telecom' })],
    ])
  })

  it('works out nothing for a record with no existing record', () => {
    // Arrange
    const planned = PlannedRecord.make(
      MatchedRecord.unmatched(tyra),
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    )

    // Act
    const possibleMerges = possibleMergesOf(planOf(planned))

    // Assert
    expect(HashMap.has(possibleMerges, tyra.key)).toBe(false)
  })
})

describe('possibleMergesOf, two records into one existing record', () => {
  /** Tyra as `b.har` brings her off another server, giving her the same gender. */
  const tyraFromB = incomingRecordOf(
    tyraWire({
      identifier: [{ system: 'https://b.example/Patient', value: 'tb-42' }],
      gender: 'female',
    }),
    'Patient/tb-42',
    'b.har'
  )

  /** The second record's differences from `bare`, once the first merges into it by `firstChoice`. */
  const secondDifferencesAfter = (firstChoice: RecordChoice.Type): readonly Difference.Type[] => {
    const plan = planOf(
      PlannedRecord.withChoice(needingDecision(tyra, [probableMatch(bare)]), firstChoice),
      needingDecision(tyraFromB, [probableMatch(bare)])
    )
    return Option.match(
      MergeDifferences.possibleMergeInto(possibleMergesOf(plan), tyraFromB.key, bare),
      {
        onNone: () => [],
        onSome: ({ inPlan }) => inPlan.differences,
      }
    )
  }

  it("compares the second record with the existing record as the first one's merge leaves it", () => {
    expect([
      secondDifferencesAfter(RecordChoice.mergeTakingNoField(bare)),
      secondDifferencesAfter(
        RecordChoice.mergeTakingEveryField(bare, [Difference.FillsGap({ field: 'gender' })])
      ),
    ]).toEqual([[Difference.FillsGap({ field: 'gender' })], []])
  })
})

describe('MergeDifferences.possibleMergeInto', () => {
  it('finds the possible merge into a server record, and none into a record that is not one', () => {
    const possibleMerges = possibleMergesOf(
      planOf(needingDecision(tyra, [probableMatch(withPhone)]))
    )

    expect([
      Option.map(
        MergeDifferences.possibleMergeInto(possibleMerges, tyra.key, withPhone),
        ({ existing }) => existing
      ),
      MergeDifferences.possibleMergeInto(possibleMerges, tyra.key, bare),
    ]).toEqual([Option.some(withPhone), Option.none()])
  })
})

describe('MergeDifferences.differingFieldsOf', () => {
  it('is every field a possible merge differs on, once, in the order they first come', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(picked), probableMatch(withPhone)]))
    const possibleMerges = MergeDifferences.possibleMergesOfRecord(possibleMergesOf(plan), tyra.key)

    expect(MergeDifferences.differingFieldsOf(possibleMerges)).toEqual(['telecom', 'gender'])
  })
})

describe('MergeDifferences.sameIdentityFieldsOf', () => {
  it('keeps the identity fields no possible merge differs on, and none without a possible merge', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(picked), probableMatch(withPhone)]))
    const possibleMerges = MergeDifferences.possibleMergesOfRecord(possibleMergesOf(plan), tyra.key)
    const stated = ['name', 'birthDate', 'gender']

    expect([
      MergeDifferences.sameIdentityFieldsOf(stated, possibleMerges),
      MergeDifferences.sameIdentityFieldsOf(stated, []),
    ]).toEqual([['name', 'birthDate'], []])
  })
})

describe('MergeDifferences.fieldsTakenInto', () => {
  it('is the fields a merge into the server record takes, and nothing for any other choice', () => {
    const fillingGaps = RecordChoice.mergeTakingEveryField(withPhone, [
      Difference.FillsGap({ field: 'gender' }),
    ])

    expect([
      MergeDifferences.fieldsTakenInto(Option.some(fillingGaps), withPhone),
      MergeDifferences.fieldsTakenInto(Option.some(fillingGaps), bare),
      MergeDifferences.fieldsTakenInto(Option.some(RecordChoice.DontAdd()), withPhone),
      MergeDifferences.fieldsTakenInto(Option.none(), withPhone),
    ]).toEqual([Option.some(HashSet.make('gender')), Option.none(), Option.none(), Option.none()])
  })
})

describe('MergeDifferences.takenAmong', () => {
  it('counts the differences whose field is taken', () => {
    const differences = [
      Difference.FillsGap({ field: 'gender' }),
      Difference.Overwrites({ field: 'telecom' }),
    ]

    expect([
      MergeDifferences.takenAmong(differences, HashSet.empty()),
      MergeDifferences.takenAmong(differences, HashSet.make('gender', 'address')),
      MergeDifferences.takenAmong(differences, HashSet.make('gender', 'telecom')),
    ]).toEqual([0, 1, 2])
  })
})

describe('MergeDifferences.takenShareOf', () => {
  const differences = [
    Difference.FillsGap({ field: 'gender' }),
    Difference.Overwrites({ field: 'telecom' }),
  ]

  it('says whether every difference, some or none is taken', () => {
    expect([
      MergeDifferences.takenShareOf(differences, HashSet.make('gender', 'telecom')),
      MergeDifferences.takenShareOf(differences, HashSet.make('gender')),
      MergeDifferences.takenShareOf(differences, HashSet.empty()),
    ]).toEqual([
      { share: 'Every', taken: 2, differing: 2 },
      { share: 'Some', taken: 1, differing: 2 },
      { share: 'None', taken: 0, differing: 2 },
    ])
  })

  it('decides over the current differences only, a field taken that no longer differs counting for nothing', () => {
    expect([
      MergeDifferences.takenShareOf(
        [Difference.FillsGap({ field: 'telecom' })],
        HashSet.make('gender', 'telecom')
      ),
      MergeDifferences.takenShareOf(
        [Difference.FillsGap({ field: 'telecom' })],
        HashSet.make('gender')
      ),
    ]).toEqual([
      { share: 'Every', taken: 1, differing: 1 },
      { share: 'None', taken: 0, differing: 1 },
    ])
  })
})

describe('MergeDifferences.differsOn', () => {
  it("is whether a field is one of the possible merge's differences", () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(withPhone)]))
    const [possibleMerge] = MergeDifferences.possibleMergesOfRecord(
      possibleMergesOf(plan),
      tyra.key
    )

    expect(
      ['gender', 'telecom', 'birthDate'].map(
        (field) => possibleMerge !== undefined && MergeDifferences.differsOn(possibleMerge, field)
      )
    ).toEqual([true, true, false])
  })
})

describe('MergeDifferences.identifiersAddedBy', () => {
  it('is each identifier the incoming record carries that the kept record lacks', () => {
    const carrying = storedOf({
      ...tyraWire({ identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }] }),
      id: 's-4',
    })
    const plan = planOf(needingDecision(tyra, [probableMatch(bare), probableMatch(carrying)]))
    const possibleMerges = MergeDifferences.possibleMergesOfRecord(possibleMergesOf(plan), tyra.key)

    expect(
      possibleMerges.map((possibleMerge) =>
        MergeDifferences.identifiersAddedBy(possibleMerge).map(({ system, value }) => ({
          system: String(system),
          value,
        }))
      )
    ).toEqual([[{ system: 'https://a.example/Patient', value: 'pat-7' }], []])
  })
})
