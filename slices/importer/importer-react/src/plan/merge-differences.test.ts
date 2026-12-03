import {
  Difference,
  type ImportPlan,
  PlanEntry,
  RecordChoice,
} from '@wildflowerhealthio/importer-core/domain'
import { possibleMergesOf, possibleMergesOfRecord } from '@wildflowerhealthio/importer-core/review'
import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as MergeDifferences from './merge-differences.ts'
import {
  incomingRecordOf,
  planOfEntries,
  needingDecision,
  tyraWire,
  probableMatch,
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
    const possibleMerges = possibleMergesOfRecord(possibleMergesOf(plan), tyra.key)

    expect(MergeDifferences.differingFieldsOf(possibleMerges)).toEqual(['telecom', 'gender'])
  })
})

describe('MergeDifferences.sameIdentityFieldsOf', () => {
  it('keeps the identity fields no possible merge differs on, and none without a possible merge', () => {
    const plan = planOf(needingDecision(tyra, [probableMatch(picked), probableMatch(withPhone)]))
    const possibleMerges = possibleMergesOfRecord(possibleMergesOf(plan), tyra.key)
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
    const [possibleMerge] = possibleMergesOfRecord(possibleMergesOf(plan), tyra.key)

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
    const possibleMerges = possibleMergesOfRecord(possibleMergesOf(planOf(entry)), tyra.key)
    const incoming = PlanEntry.reviewedResourceOf(entry)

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
