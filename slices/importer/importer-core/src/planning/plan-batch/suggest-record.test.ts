import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  type FhirResourceWithoutId,
  literalReferenceOf,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, HashSet, Match, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  Contribution,
  ContributionsMemo,
  Difference,
  DifferencesMemo,
  RecordWithCandidates,
  RecordChoice,
  Suggestion,
} from '../../domain/index.ts'
import { formatKinds, formatRegistry } from '../../formats/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'
import {
  exactMatches,
  fuzzyMatches,
  fileSetRecordOf,
  countingMinter,
  detached,
  drBrownWire,
  SOURCE,
  stored,
  tyraWithCandidatesArbitrary,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'
import { type SuggestionFacts, suggestRecord } from './suggest-record.ts'

/**
 * The facts of the record of `resource` with `searchResult`, nothing under
 * its derived id, no identity match of another patient and no reference to
 * it unless given, nothing taken earlier.
 */
const factsFor = (
  resource: Parameters<typeof fileSetRecordOf>[0],
  searchResult: ResourceMatch.SearchResult,
  {
    serverRecordUnderDerivedId = Option.none(),
    ...overrides
  }: Partial<Omit<SuggestionFacts, 'recordWithCandidates'>> & {
    readonly serverRecordUnderDerivedId?: Option.Option<FhirResourceWithId>
  } = {}
): SuggestionFacts => {
  const [record] = groupFileSetRecords([fileSetRecordOf(resource, 'record')]).records
  if (record === undefined) throw new Error('A resource makes a record')
  return {
    recordWithCandidates: RecordWithCandidates.make(countingMinter(), {
      record,
      searchResult,
      serverRecordUnderDerivedId,
    }),
    identityMatchesOfAnotherPatient: [],
    isReferenced: false,
    accumulatedIntoExisting: MergeSequencesByExistingRecord.empty,
    differencesMemo: DifferencesMemo.make([]),
    contributionsMemo: ContributionsMemo.make(),
    ...overrides,
  }
}

/** A suggestion as its reason's tag, whether it needs a decision, and its choice summarised. */
const summaryOf = (suggestion: Suggestion.Type): unknown => ({
  reason: suggestion.reason._tag,
  needsDecision: Suggestion.isAskedOfReviewer(suggestion.reason),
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

const weightWire = {
  resourceType: 'Observation',
  identifier: [{ system: SOURCE, value: 'weight' }],
  status: 'final',
  code: { text: 'Weight' },
}
const weightNamingNoPatient = detached(weightWire)

describe('suggestRecord', () => {
  it('should merge into the one server record found by identifier, taking no field, when nothing differs', () => {
    // Arrange
    const sameTyra = detached(tyraWire('tyra'))

    // Act
    const suggestion = suggestRecord(factsFor(sameTyra, exactMatches(storedTyra)))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentityMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: [] }),
    })
  })

  it('should merge an identity match whose fields differ into the server record, taking only the fields that fill a gap', () => {
    // Arrange
    const differingTyra = detached(
      tyraWire('tyra', { gender: 'female', name: [{ family: 'Ashford' }] })
    )

    // Act
    const suggestion = suggestRecord(factsFor(differingTyra, exactMatches(storedTyra)))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentityMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should merge into the server record under the derived id when nothing was found by identifier', () => {
    // Arrange / Act
    const suggestion = suggestRecord(
      factsFor(tyra, ResourceMatch.NothingFound(), {
        serverRecordUnderDerivedId: Option.some(storedTyra),
      })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentityMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should save a record nothing stored matches as new', () => {
    // Arrange / Act
    const suggestion = suggestRecord(
      factsFor(tyra, ResourceMatch.NothingFound(), { isReferenced: true })
    )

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
      factsFor(tyra, fuzzyMatches([storedTyra, 'possible']), { isReferenced: true })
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
      factsFor(drBrown, fuzzyMatches([storedBrown, 'probable']), { isReferenced: true })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NameMatchReferenced',
      needsDecision: true,
      choice: Option.some({ use: 'Practitioner/pr-1', fieldsTaken: [] }),
    })
  })

  it('should leave a referenced record with two probable fuzzy matches undecided in Needs a decision', () => {
    // Arrange
    const searchResult = fuzzyMatches(
      [stored({ ...tyraWire('a'), id: 'p-a' }), 'probable'],
      [stored({ ...tyraWire('b'), id: 'p-b' }), 'probable'],
      [stored({ ...tyraWire('c'), id: 'p-c' }), 'possible']
    )

    // Act
    const suggestion = suggestRecord(factsFor(tyra, searchResult, { isReferenced: true }))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NameMatchReferenced',
      needsDecision: true,
      choice: Option.none(),
    })
  })

  it('should pre-select the one probable candidate, a possible one beside it not counting', () => {
    // Arrange
    const searchResult = fuzzyMatches(
      [storedTyra, 'probable'],
      [stored({ ...tyraWire('c'), id: 'p-c' }), 'possible']
    )

    // Act
    const suggestion = suggestRecord(factsFor(tyra, searchResult, { isReferenced: true }))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NameMatchReferenced',
      needsDecision: true,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should save a record with only fuzzy matches that nothing references as new', () => {
    // Arrange / Act
    const suggestion = suggestRecord(factsFor(tyra, fuzzyMatches([storedTyra, 'probable'])))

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
      const searchResult = exactMatches(storedTyra, stored({ ...tyraWire('tyra'), id: 'p-2' }))

      // Act
      const suggestion = suggestRecord(
        factsFor(tyra, searchResult, {
          isReferenced,
          serverRecordUnderDerivedId: Option.some(storedTyra),
        })
      )

      // Assert
      expect(summaryOf(suggestion)).toEqual({
        reason: 'SeveralIdentityMatches',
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
      factsFor(tyra, exactMatches(storedTyra), {
        serverRecordUnderDerivedId: Option.some(underDerivedId),
      })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'SeveralIdentityMatches',
      needsDecision: true,
      choice: Option.none(),
    })
  })

  it('should merge into the server record found by identifier that also sits under the derived id', () => {
    // Arrange / Act
    const suggestion = suggestRecord(
      factsFor(tyra, exactMatches(storedTyra), {
        serverRecordUnderDerivedId: Option.some(storedTyra),
      })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentityMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should leave the fields an earlier record takes out of the gaps it fills', () => {
    // Arrange
    const earlier = detached(tyraWire('tyra-copy', { gender: 'female' }))
    const accumulatedIntoExisting = MergeSequencesByExistingRecord.withContribution(
      MergeSequencesByExistingRecord.empty,
      Contribution.TakenFields({
        existing: storedTyra,
        incomingResource: earlier,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const suggestion = suggestRecord(
      factsFor(tyra, exactMatches(storedTyra), { accumulatedIntoExisting })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentityMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: [] }),
    })
  })
})

describe('suggestRecord, a clinical record that names no patient', () => {
  it('should put it in Needs a decision with Don’t add suggested when the server holds none of it', () => {
    // Arrange / Act
    const suggestion = suggestRecord(factsFor(weightNamingNoPatient, ResourceMatch.NothingFound()))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NamesNoPatient',
      needsDecision: true,
      choice: Option.some("don't add"),
    })
  })

  it.each([
    ['names a patient', { subject: { reference: 'Patient/p-1' } }],
    ['names none either', {}],
  ])('should merge it into its one identity match, asking nothing, when that %s', (_, fields) => {
    // Arrange
    const storedWeight = stored({ ...weightWire, ...fields, id: 'o-1' })

    // Act
    const suggestion = suggestRecord(factsFor(weightNamingNoPatient, exactMatches(storedWeight)))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'OneIdentityMatch',
      needsDecision: false,
      choice: Option.some({ use: 'Observation/o-1', fieldsTaken: [] }),
    })
  })

  it.each([
    { resourceType: 'Binary', contentType: 'application/pdf' },
    { resourceType: 'Location', name: 'Corner Pharmacy' },
    { resourceType: 'Organization', name: 'Corner Clinic' },
    { resourceType: 'Provenance', target: [], recorded: '2026-01-02T00:00:00Z', agent: [] },
  ])('should save a $resourceType as new, its type never one patient’s record', (wire) => {
    // Act
    const { reason } = suggestRecord(factsFor(detached(wire), ResourceMatch.NothingFound()))

    // Assert
    expect(reason).toEqual(Suggestion.NoMatch())
  })

  it('should ask about a DocumentReference with no subject, but not about a source file of any format', () => {
    // Arrange
    const documentIn = (category: readonly object[]): FhirResourceWithoutId =>
      detached({ resourceType: 'DocumentReference', status: 'current', category, content: [] })
    const reasonFor = (document: FhirResourceWithoutId): Suggestion.Reason =>
      suggestRecord(factsFor(document, ResourceMatch.NothingFound())).reason

    // Act
    const reasons = {
      visitNote: reasonFor(documentIn([{ text: 'Visit note' }])),
      sourceFiles: formatKinds.map((kind) =>
        reasonFor(documentIn([{ coding: [formatRegistry[kind].sourceFileFormat.coding] }]))
      ),
    }

    // Assert
    expect(reasons).toEqual({
      visitNote: Suggestion.NamesNoPatient(),
      sourceFiles: formatKinds.map(() => Suggestion.NoMatch()),
    })
  })

  it('should leave it undecided when several server records carry its identifiers', () => {
    // Arrange
    const searchResult = exactMatches(
      stored({ ...weightWire, id: 'o-1' }),
      stored({ ...weightWire, id: 'o-2' })
    )

    // Act
    const suggestion = suggestRecord(factsFor(weightNamingNoPatient, searchResult))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'SeveralIdentityMatches',
      needsDecision: true,
      choice: Option.none(),
    })
  })
})

describe('suggestRecord, an identity match of another patient', () => {
  const storedWeight = stored({ ...weightWire, id: 'o-1' })

  it('should leave the record undecided, though the matcher grades the match certain', () => {
    // Act
    const suggestion = suggestRecord(
      factsFor(weightNamingNoPatient, exactMatches(storedWeight), {
        identityMatchesOfAnotherPatient: [storedWeight],
      })
    )

    // Assert
    expect(suggestion).toEqual(
      Suggestion.make(
        Option.none(),
        Suggestion.IdentityMatchOfAnotherPatient({ identityMatch: storedWeight })
      )
    )
  })

  it('should say which of several identity matches are another patient’s', () => {
    // Arrange
    const strangersWeight = stored({ ...weightWire, id: 'o-2' })

    // Act
    const suggestion = suggestRecord(
      factsFor(weightNamingNoPatient, exactMatches(storedWeight, strangersWeight), {
        identityMatchesOfAnotherPatient: [strangersWeight],
      })
    )

    // Assert
    expect(suggestion).toEqual(
      Suggestion.make(
        Option.none(),
        Suggestion.SeveralIdentityMatches({ ofAnotherPatient: [strangersWeight] })
      )
    )
  })
})

/** A reason's tag, and for one identity match the differences and the values of the identifiers its merge adds. */
const changesOf = (reason: Suggestion.Reason): unknown =>
  reason._tag === 'OneIdentityMatch'
    ? {
        tag: reason._tag,
        differences: reason.differences,
        identifiersAdded: reason.identifiersAdded.map(({ value }) => value),
      }
    : { tag: reason._tag }

describe('suggestRecord, one reason per rule', () => {
  const probableFuzzyMatch = fuzzyMatches([storedTyra, 'probable'])

  it.each([
    ['nothing differs', detached(tyraWire('tyra')), [], []],
    [
      'fields differ',
      detached(tyraWire('tyra', { gender: 'female', name: [{ family: 'Ashford' }] })),
      [Difference.FillsGap({ field: 'gender' }), Difference.Overwrites({ field: 'name' })],
      [],
    ],
    [
      'only an identifier is added',
      detached({
        ...tyraWire('tyra'),
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: SOURCE, value: 'tyra-chart' },
        ],
      }),
      [],
      ['tyra-chart'],
    ],
  ])(
    'should give rule 3, a certain identity match, the reason OneIdentityMatch holding what the merge changes when %s',
    (_, resource, differences, identifiersAdded) => {
      // Arrange
      const facts = factsFor(resource, exactMatches(storedTyra))

      // Act
      const { reason } = suggestRecord(facts)

      // Assert
      expect(changesOf(reason)).toEqual({ tag: 'OneIdentityMatch', differences, identifiersAdded })
    }
  )

  it('should give rule 3 the identifiers and differences against the server record with what an earlier record contributes to it applied', () => {
    // Arrange — an earlier record takes Tyra's gender and adds `tyra-chart`
    const charted = detached({
      ...tyraWire('tyra', { gender: 'female' }),
      identifier: [
        { system: SOURCE, value: 'tyra' },
        { system: SOURCE, value: 'tyra-chart' },
      ],
    })
    const accumulatedIntoExisting = MergeSequencesByExistingRecord.withContribution(
      MergeSequencesByExistingRecord.empty,
      Contribution.TakenFields({
        existing: storedTyra,
        incomingResource: charted,
        fieldsTaken: HashSet.make('gender'),
      })
    )

    // Act
    const { reason } = suggestRecord(
      factsFor(charted, exactMatches(storedTyra), { accumulatedIntoExisting })
    )

    // Assert
    expect(changesOf(reason)).toEqual({
      tag: 'OneIdentityMatch',
      differences: [],
      identifiersAdded: [],
    })
  })

  it('should give rule 4, a Patient whose identity match is born another day, the reason IdentityMatchBornAnotherDay', () => {
    // Arrange
    const bornAnotherDay = detached(tyraWire('tyra', { birthDate: '1950-06-07' }))

    // Act
    const { reason } = suggestRecord(factsFor(bornAnotherDay, exactMatches(storedTyra)))

    // Assert
    expect(reason).toEqual(Suggestion.IdentityMatchBornAnotherDay())
  })

  it('should give rule 5, a clinical record that names no patient, the reason NamesNoPatient', () => {
    // Arrange
    const facts = factsFor(weightNamingNoPatient, ResourceMatch.NothingFound())

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NamesNoPatient())
  })

  it('should give rule 6, no fuzzy match that counts, the reason NoMatch', () => {
    // Arrange
    const facts = factsFor(tyra, fuzzyMatches([storedTyra, 'possible']), {
      isReferenced: true,
    })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NoMatch())
  })

  it('should give rule 7, a fuzzy match of a referenced record, the reason NameMatchReferenced', () => {
    // Arrange
    const facts = factsFor(tyra, probableFuzzyMatch, { isReferenced: true })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NameMatchReferenced())
  })

  it('should give rule 8, a fuzzy match of a record nothing references, the reason NameMatchNotReferenced', () => {
    // Arrange
    const facts = factsFor(tyra, probableFuzzyMatch, { isReferenced: false })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NameMatchNotReferenced())
  })
})

describe('suggestRecord, merging into an existing record', () => {
  it('should only suggest merging into a server record the search found or the one under the derived id', () => {
    fc.assert(
      fc.property(tyraWithCandidatesArbitrary, fc.boolean(), (withCandidates, isReferenced) => {
        // Arrange
        const facts = factsFor(tyra, withCandidates.searchResult, {
          serverRecordUnderDerivedId: withCandidates.serverRecordUnderDerivedId,
          isReferenced,
        })
        const held = [
          ...ResourceMatch.resourcesFoundExactlyByIdentifierOf(withCandidates.searchResult),
          ...ResourceMatch.fuzzyMatchesOf(withCandidates.searchResult).map(
            ({ resource }) => resource
          ),
          ...Option.toArray(withCandidates.serverRecordUnderDerivedId),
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
