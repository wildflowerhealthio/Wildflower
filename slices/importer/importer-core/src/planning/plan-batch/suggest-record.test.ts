import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, HashMap, HashSet, Match, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import * as DifferencesMemo from '../../domain/differences/differences-memo.ts'
import * as MatchedRecord from '../../domain/matches/matched-record.ts'
import * as RecordChoice from '../../domain/plan/record-choice.ts'
import * as Suggestion from '../../domain/plan/suggestion.ts'
import * as Contributions from '../../merging/contributions.ts'
import {
  candidate,
  copyOf,
  countingMinter,
  detached,
  drBrownWire,
  stored,
  tyraMatchedArbitrary,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { groupPlacedResources } from './group-placed-resources.ts'
import { type SuggestionFacts, suggestRecord } from './suggest-record.ts'

/** The facts of the record of `resource` with `candidates`, nothing under its derived id unless given, nothing taken earlier. */
const factsFor = (
  resource: Parameters<typeof copyOf>[0],
  candidates: readonly ResourceMatch.Candidate[],
  {
    serverRecordUnderDerivedId = Option.none(),
    ...overrides
  }: Partial<Omit<SuggestionFacts, 'matchedRecord'>> & {
    readonly serverRecordUnderDerivedId?: Option.Option<FhirResourceWithId>
  } = {}
): SuggestionFacts => {
  const [record] = groupPlacedResources([copyOf(resource, 'record')]).records
  if (record === undefined) throw new Error('A resource makes a record')
  return {
    matchedRecord: MatchedRecord.make(countingMinter(), {
      record,
      candidates,
      serverRecordUnderDerivedId,
    }),
    isReferenced: false,
    contributionsAhead: Contributions.empty,
    differencesMemo: DifferencesMemo.of([]),
    ...overrides,
  }
}

/** A suggestion as its reason's tag, whether it needs a decision, and its choice summarised. */
const summaryOf = (suggestion: Suggestion.Type): unknown => ({
  reason: suggestion.reason._tag,
  needsDecision: Suggestion.needsDecision(suggestion.reason),
  choice: Option.map(suggestion.choice, (choice) =>
    Match.value(choice).pipe(
      Match.tagsExhaustive({
        MergeIntoExistingRecord: ({ existing, fieldsTaken }) => ({
          use: literalReferenceOf(existing),
          fieldsTaken: [...HashSet.values(fieldsTaken)].toSorted(),
        }),
        SaveAsNewRecord: () => 'save as new',
        DontAdd: () => "don't add",
      })
    )
  ),
})

const tyra = detached(tyraWire('tyra', { gender: 'female' }))
const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })

describe('suggestRecord', () => {
  it('should merge into the one server record found by identifier, taking no field, when nothing differs', () => {
    // Arrange
    const sameTyra = detached(tyraWire('tyra'))

    // Act
    const suggestion = suggestRecord(
      factsFor(sameTyra, [candidate(storedTyra, 'certain', 'identifier')])
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentifierMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: [] }),
    })
  })

  it('should merge an identifier match whose fields differ into the server record, taking only the fields that fill a gap', () => {
    // Arrange
    const differingTyra = detached(tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' }))

    // Act
    const suggestion = suggestRecord(
      factsFor(differingTyra, [candidate(storedTyra, 'certain', 'identifier')])
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentifierMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should merge into the server record under the derived id when nothing was found by identifier', () => {
    // Arrange / Act
    const suggestion = suggestRecord(
      factsFor(tyra, [], { serverRecordUnderDerivedId: Option.some(storedTyra) })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentifierMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should save a record nothing stored matches as new', () => {
    // Arrange / Act
    const suggestion = suggestRecord(factsFor(tyra, [], { isReferenced: true }))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NoMatch',
      needsDecision: false,
      choice: Option.some('save as new'),
    })
  })

  it('should save a record with only possible matches as new, as though nothing matched', () => {
    // Arrange / Act
    const suggestion = suggestRecord(
      factsFor(tyra, [candidate(storedTyra, 'possible', 'name')], { isReferenced: true })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NoMatch',
      needsDecision: false,
      choice: Option.some('save as new'),
    })
  })

  it('should put Dr. Brown, with one probable candidate and referenced, in Needs a decision with it suggested', () => {
    // Arrange
    const drBrown = detached(drBrownWire)
    const storedBrown = stored({
      resourceType: 'Practitioner',
      id: 'pr-1',
      name: [{ family: 'Brown', given: ['Jonathan'] }],
    })

    // Act
    const suggestion = suggestRecord(
      factsFor(drBrown, [candidate(storedBrown, 'probable', 'name')], { isReferenced: true })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NameMatchReferenced',
      needsDecision: true,
      choice: Option.some({ use: 'Practitioner/pr-1', fieldsTaken: [] }),
    })
  })

  it('should leave a referenced record with two probable candidates undecided in Needs a decision', () => {
    // Arrange
    const candidates = [
      candidate(stored({ ...tyraWire('a'), id: 'p-a' }), 'probable', 'name'),
      candidate(stored({ ...tyraWire('b'), id: 'p-b' }), 'probable', 'name'),
      candidate(stored({ ...tyraWire('c'), id: 'p-c' }), 'possible', 'name'),
    ]

    // Act
    const suggestion = suggestRecord(factsFor(tyra, candidates, { isReferenced: true }))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NameMatchReferenced',
      needsDecision: true,
      choice: Option.none(),
    })
  })

  it('should pre-select the one probable candidate, a possible one beside it not counting', () => {
    // Arrange
    const candidates = [
      candidate(storedTyra, 'probable', 'name'),
      candidate(stored({ ...tyraWire('c'), id: 'p-c' }), 'possible', 'name'),
    ]

    // Act
    const suggestion = suggestRecord(factsFor(tyra, candidates, { isReferenced: true }))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NameMatchReferenced',
      needsDecision: true,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should save a record with only look-alikes that nothing references as new', () => {
    // Arrange / Act
    const suggestion = suggestRecord(factsFor(tyra, [candidate(storedTyra, 'probable', 'name')]))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NameMatchNotReferenced',
      needsDecision: false,
      choice: Option.some('save as new'),
    })
  })

  it.each([true, false])(
    'should leave a record several server records carry the identifiers of undecided in Needs a decision (referenced: %s)',
    (isReferenced) => {
      // Arrange
      const candidates = [
        candidate(storedTyra, 'probable', 'identifier'),
        candidate(stored({ ...tyraWire('tyra'), id: 'p-2' }), 'probable', 'identifier'),
      ]

      // Act
      const suggestion = suggestRecord(
        factsFor(tyra, candidates, {
          isReferenced,
          serverRecordUnderDerivedId: Option.some(storedTyra),
        })
      )

      // Assert
      expect(summaryOf(suggestion)).toEqual({
        reason: 'SeveralIdentifierMatches',
        needsDecision: true,
        choice: Option.none(),
      })
    }
  )

  it('should leave a record undecided when one server record carries its identifiers and another sits under its derived id', () => {
    // Arrange
    const underDerivedId = stored({ ...tyraWire('tyra'), identifier: [], id: 'p-derived' })

    // Act
    const suggestion = suggestRecord(
      factsFor(tyra, [candidate(storedTyra, 'certain', 'identifier')], {
        serverRecordUnderDerivedId: Option.some(underDerivedId),
      })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'SeveralIdentifierMatches',
      needsDecision: true,
      choice: Option.none(),
    })
  })

  it('should merge into the server record found by identifier that also sits under the derived id', () => {
    // Arrange / Act
    const suggestion = suggestRecord(
      factsFor(tyra, [candidate(storedTyra, 'certain', 'identifier')], {
        serverRecordUnderDerivedId: Option.some(storedTyra),
      })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentifierMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should leave the fields an earlier record takes out of the gaps it fills', () => {
    // Arrange
    const earlier = detached(tyraWire('tyra-copy', { gender: 'female' }))
    const contributionsAhead: Contributions.Type = HashMap.make([
      literalReferenceOf(storedTyra),
      Arr.of({
        existing: storedTyra,
        incomingResource: earlier,
        fieldsTaken: HashSet.make('gender'),
        isEdit: false,
      }),
    ])

    // Act
    const suggestion = suggestRecord(
      factsFor(tyra, [candidate(storedTyra, 'certain', 'identifier')], { contributionsAhead })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentifierMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: [] }),
    })
  })
})

describe('suggestRecord, one reason per rule', () => {
  const lookAlike = candidate(storedTyra, 'probable', 'name')

  it('should give rule 1, several server copies, the reason SeveralIdentifierMatches', () => {
    // Arrange
    const facts = factsFor(tyra, [candidate(storedTyra, 'certain', 'identifier')], {
      serverRecordUnderDerivedId: Option.some(stored({ ...tyraWire('tyra'), id: 'p-derived' })),
    })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.SeveralIdentifierMatches())
  })

  it.each([
    ['nothing differs', detached(tyraWire('tyra'))],
    ['fields differ', detached(tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' }))],
  ])(
    'should give rule 2, one server copy, the reason OneIdentifierMatch when %s',
    (_, resource) => {
      // Arrange
      const facts = factsFor(resource, [candidate(storedTyra, 'certain', 'identifier')])

      // Act
      const { reason } = suggestRecord(facts)

      // Assert
      expect(reason).toEqual(Suggestion.OneIdentifierMatch())
    }
  )

  it('should give rule 3, no look-alike that counts, the reason NoMatch', () => {
    // Arrange
    const facts = factsFor(tyra, [candidate(storedTyra, 'possible', 'name')], {
      isReferenced: true,
    })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NoMatch())
  })

  it('should give rule 4, a look-alike of a referenced record, the reason NameMatchReferenced', () => {
    // Arrange
    const facts = factsFor(tyra, [lookAlike], { isReferenced: true })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NameMatchReferenced())
  })

  it('should give rule 5, a look-alike of a record nothing references, the reason NameMatchNotReferenced', () => {
    // Arrange
    const facts = factsFor(tyra, [lookAlike], { isReferenced: false })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NameMatchNotReferenced())
  })
})

describe('suggestRecord, merging into an existing record', () => {
  it('should only suggest merging into one of the matched record’s candidates or its record under the derived id', () => {
    fc.assert(
      fc.property(tyraMatchedArbitrary, fc.boolean(), (matched, isReferenced) => {
        // Arrange
        const facts = factsFor(tyra, matched.candidates, {
          serverRecordUnderDerivedId: matched.serverRecordUnderDerivedId,
          isReferenced,
        })
        const held = [
          ...matched.candidates.map(({ resource }) => resource),
          ...Option.toArray(matched.serverRecordUnderDerivedId),
        ]

        // Act
        const suggestion = suggestRecord(facts)

        // Assert
        expect(
          Option.filter(suggestion.choice, RecordChoice.is('MergeIntoExistingRecord')).pipe(
            Option.filter(
              ({ existing }) => !held.some((resource) => sameStoredResource(resource, existing))
            )
          )
        ).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
