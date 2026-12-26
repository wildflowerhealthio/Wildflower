import {
  Difference,
  type ImportPlan,
  type PlanEntry,
  RecordChoice,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { possibleMergesOfRecord } from '@wildflowerhealthio/importer-core/review'
import {
  mergeTakingEveryField,
  mergeTakingNoField,
} from '@wildflowerhealthio/importer-core/testing'
import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as MergeDifferences from './merge-differences.ts'
import {
  incomingRecordOf,
  planOfEntries,
  needingDecision,
  tyraWire,
  probableMatch,
  reviewedPlanOf,
  storedOf,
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

/** A stored Tyra stating her gender as `tyra` does. */
const picked = storedOf({ ...tyraWire({ gender: 'female' }), id: 's-3' })

/** A plan of `entries`, nothing stored of any external reference. */
const planOf = (...entries: readonly PlanEntry.Type[]): ImportPlan.Type => planOfEntries(entries)

describe('MergeDifferences.differingFieldsOf', () => {
  it('is every field a possible merge differs on, once, in the order they first come', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(picked), probableMatch(withPhone)]))
    const possibleMerges = possibleMergesOfRecord(reviewedPlanOf(plan).possibleMerges, tyra.key)

    expect(MergeDifferences.differingFieldsOf(possibleMerges)).toEqual(['telecom', 'gender'])
  })
})

describe('MergeDifferences.sameIdentityFieldsOf', () => {
  it('keeps the identity fields no possible merge differs on, and none without a possible merge', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(picked), probableMatch(withPhone)]))
    const possibleMerges = possibleMergesOfRecord(reviewedPlanOf(plan).possibleMerges, tyra.key)
    const stated = ['name', 'birthDate', 'gender']

    expect([
      MergeDifferences.sameIdentityFieldsOf(stated, possibleMerges),
      MergeDifferences.sameIdentityFieldsOf(stated, []),
    ]).toEqual([['name', 'birthDate'], []])
  })
})

describe('MergeDifferences.fieldsTakenInto', () => {
  it('is the fields a merge into the server record takes, and nothing for any other choice', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(withPhone), probableMatch(bare)]))
    const [intoWithPhone, intoBare] = possibleMergesOfRecord(
      reviewedPlanOf(plan).possibleMerges,
      tyra.key
    )
    if (intoWithPhone === undefined || intoBare === undefined)
      throw new Error('Tyra has two possible merges')
    const fillingGaps = mergeTakingEveryField(withPhone, [Difference.FillsGap({ field: 'gender' })])

    expect([
      MergeDifferences.fieldsTakenInto(Option.some(fillingGaps), intoWithPhone),
      MergeDifferences.fieldsTakenInto(Option.some(fillingGaps), intoBare),
      MergeDifferences.fieldsTakenInto(Option.some(RecordChoice.DontAdd()), intoWithPhone),
      MergeDifferences.fieldsTakenInto(Option.none(), intoWithPhone),
    ]).toEqual([Option.some(HashSet.make('gender')), Option.none(), Option.none(), Option.none()])
  })
})

describe('MergeDifferences.possibleMergeChosenBy', () => {
  it('is the possible merge the choice merges into, and none for a merge into another record or any other choice', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(picked), probableMatch(withPhone)]))
    const possibleMerges = possibleMergesOfRecord(reviewedPlanOf(plan).possibleMerges, tyra.key)
    const existingChosenBy = (choice: Option.Option<RecordChoice.Type>): string | null =>
      Option.getOrNull(
        Option.map(
          MergeDifferences.possibleMergeChosenBy(possibleMerges, choice),
          ({ into: existing }) => existing.id
        )
      )

    expect([
      existingChosenBy(Option.some(mergeTakingNoField(withPhone))),
      existingChosenBy(Option.some(mergeTakingNoField(bare))),
      existingChosenBy(Option.some(RecordChoice.SaveAsNewRecord())),
      existingChosenBy(Option.none()),
    ]).toEqual(['s-1', null, null, null])
  })
})

/** A stored Tyra stating all `tyra` states. */
const alike = storedOf({
  ...tyraWire({
    identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }],
    gender: 'female',
    telecom: [{ system: 'phone', value: '555-0199' }],
  }),
  id: 's-4',
})

describe('MergeDifferences.chosenMergeWithDifferencesOf', () => {
  it('is the possible merge the choice merges into, its fields taken and its differences, and none for one that differs on nothing, a merge into another record or any other choice', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(withPhone), probableMatch(alike)]))
    const possibleMerges = possibleMergesOfRecord(reviewedPlanOf(plan).possibleMerges, tyra.key)
    const chosenBy = (choice: Option.Option<RecordChoice.Type>): unknown =>
      Option.getOrNull(
        Option.map(
          MergeDifferences.chosenMergeWithDifferencesOf(possibleMerges, choice),
          ({ possibleMerge, fieldsTaken, differences }) => ({
            existing: possibleMerge.into.id,
            fieldsTaken: [...fieldsTaken],
            differences: differences.map(({ field }) => field),
          })
        )
      )

    expect([
      chosenBy(
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: withPhone,
            fieldsTaken: HashSet.make('gender'),
          })
        )
      ),
      chosenBy(Option.some(mergeTakingNoField(alike))),
      chosenBy(Option.some(mergeTakingNoField(bare))),
      chosenBy(Option.some(RecordChoice.SaveAsNewRecord())),
      chosenBy(Option.none()),
    ]).toEqual([
      { existing: 's-1', fieldsTaken: ['gender'], differences: ['gender', 'telecom'] },
      null,
      null,
      null,
      null,
    ])
  })
})

describe('MergeDifferences.mergeReversingTake', () => {
  it('takes a field that was not taken and leaves one that was, keeping every other field', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(withPhone)]))
    const [possibleMerge] = possibleMergesOfRecord(reviewedPlanOf(plan).possibleMerges, tyra.key)
    if (possibleMerge === undefined) throw new Error('Tyra has a possible merge')

    /** What `choice` merges into and the fields it takes, in order. */
    const mergeShown = (choice: RecordChoice.Type): unknown =>
      RecordChoice.is('MergeIntoExistingRecord')(choice)
        ? { existing: choice.existing.id, fieldsTaken: [...choice.fieldsTaken].toSorted() }
        : null

    expect([
      mergeShown(
        MergeDifferences.mergeReversingTake(possibleMerge, HashSet.make('gender'), 'telecom')
      ),
      mergeShown(
        MergeDifferences.mergeReversingTake(
          possibleMerge,
          HashSet.make('gender', 'telecom'),
          'gender'
        )
      ),
    ]).toEqual([
      { existing: 's-1', fieldsTaken: ['gender', 'telecom'] },
      { existing: 's-1', fieldsTaken: ['telecom'] },
    ])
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
    const [possibleMerge] = possibleMergesOfRecord(reviewedPlanOf(plan).possibleMerges, tyra.key)

    expect(
      ['gender', 'telecom', 'birthDate'].map(
        (field) => possibleMerge !== undefined && MergeDifferences.differsOn(possibleMerge, field)
      )
    ).toEqual([true, true, false])
  })
})

describe('MergeDifferences.identifiersAddedBy', () => {
  it('is each identifier the incoming record carries that the existing record lacks', () => {
    const carrying = storedOf({
      ...tyraWire({ identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }] }),
      id: 's-4',
    })
    const entry = needingDecision(tyra, [probableMatch(bare), probableMatch(carrying)])
    const possibleMerges = possibleMergesOfRecord(
      reviewedPlanOf(planOf(entry)).possibleMerges,
      tyra.key
    )
    const incoming = RecordReviewed.reviewedResourceOf(entry)

    expect(
      possibleMerges.map((possibleMerge) =>
        MergeDifferences.identifiersAddedBy(incoming, possibleMerge).map(({ system, value }) => ({
          system: String(system),
          value,
        }))
      )
    ).toEqual([[{ system: 'https://a.example/Patient', value: 'pat-7' }], []])
  })
})
