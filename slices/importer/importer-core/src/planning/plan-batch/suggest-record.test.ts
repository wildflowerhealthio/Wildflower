import { PatientOfQuery, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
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
  RecordWithMatches,
  RecordChoice,
  Suggestion,
} from '../../domain/index.ts'
import { formatKinds, formatRegistry } from '../../formats/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'
import {
  exactMatches,
  fuzzyMatches,
  fileSetRecordOf,
  detached,
  keyByBatchScopedKey,
  nameBasisGraded,
  reasonHoldingMatchesOf,
  drBrownWire,
  SOURCE,
  stored,
  tyraWithCandidatesArbitrary,
  tyraWire,
  PATIENT_MATCHED_TO_NONE,
  recordWithMatches,
} from '../../testing/import-plan.test-helpers.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'
import { type SuggestionFacts, suggestRecord } from './suggest-record.ts'

/**
 * The facts of the record of `resource` with `searchResult`, nothing under
 * its derived id and nothing known of its patient unless given, nothing
 * taken earlier.
 */
const factsFor = (
  resource: Parameters<typeof fileSetRecordOf>[0],
  searchResult: ResourceMatch.SearchResult,
  {
    serverRecordUnderDerivedId = Option.none(),
    patientOfRecord = PatientOfQuery.NotCompared(),
    ...overrides
  }: Partial<Omit<SuggestionFacts, 'recordWithMatches'>> & {
    readonly serverRecordUnderDerivedId?: Option.Option<FhirResourceWithId>
    readonly patientOfRecord?: PatientOfQuery.Type
  } = {}
): SuggestionFacts => {
  const [record] = groupFileSetRecords([fileSetRecordOf(resource, 'record')]).records
  if (record === undefined) throw new Error('A resource makes a record')
  return {
    recordWithMatches: recordWithMatches(
      { record, searchResult, serverRecordUnderDerivedId },
      patientOfRecord
    ),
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
        CombineIntoIncomingRecord: () => 'combination into incoming',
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
      reason: 'MatchCertain',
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
      reason: 'MatchCertain',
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
      reason: 'MatchCertain',
      needsDecision: false,
      choice: Option.some({ use: 'Patient/p-1', fieldsTaken: ['gender'] }),
    })
  })

  it('should save a record nothing stored matches as new', () => {
    // Arrange / Act
    const suggestion = suggestRecord(factsFor(tyra, ResourceMatch.NothingFound()))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'NoMatch',
      needsDecision: false,
      choice: Option.some('save as new'),
    })
  })

  it('should put a record with only a possible match in Needs a decision, nothing pre-selected', () => {
    // Arrange / Act
    const suggestion = suggestRecord(factsFor(tyra, fuzzyMatches([storedTyra, 'possible'])))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'MatchNotCertain',
      needsDecision: true,
      choice: Option.none(),
    })
  })

  it('should put Dr. Brown, with one probable match, in Needs a decision, nothing pre-selected', () => {
    // Arrange
    const drBrown = detached(drBrownWire)
    const storedBrown = stored({
      resourceType: 'Practitioner',
      id: 'pr-1',
      name: [{ family: 'Brown', given: ['Jonathan'] }],
    })

    // Act
    const suggestion = suggestRecord(factsFor(drBrown, fuzzyMatches([storedBrown, 'probable'])))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'MatchNotCertain',
      needsDecision: true,
      choice: Option.none(),
    })
  })

  it('should leave a record with two probable matches undecided in Needs a decision', () => {
    // Arrange
    const searchResult = fuzzyMatches(
      [stored({ ...tyraWire('a'), id: 'p-a' }), 'probable'],
      [stored({ ...tyraWire('b'), id: 'p-b' }), 'probable'],
      [stored({ ...tyraWire('c'), id: 'p-c' }), 'possible']
    )

    // Act
    const suggestion = suggestRecord(factsFor(tyra, searchResult))

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'MatchNotCertain',
      needsDecision: true,
      choice: Option.none(),
    })
  })

  it('should leave a record several server records carry the identifiers of undecided in Needs a decision', () => {
    // Arrange
    const searchResult = exactMatches(storedTyra, stored({ ...tyraWire('tyra'), id: 'p-2' }))

    // Act
    const suggestion = suggestRecord(
      factsFor(tyra, searchResult, { serverRecordUnderDerivedId: Option.some(storedTyra) })
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual({
      reason: 'MatchNotCertain',
      needsDecision: true,
      choice: Option.none(),
    })
  })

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
      reason: 'MatchNotCertain',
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
      reason: 'MatchCertain',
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
      reason: 'MatchCertain',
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
      reason: 'MatchCertain',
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
      reason: 'MatchNotCertain',
      needsDecision: true,
      choice: Option.none(),
    })
  })
})

describe('suggestRecord, an identity match of another patient', () => {
  it('should leave the record undecided, though it is the only server record that carries its identifier', () => {
    // Arrange
    const weightOfTyra = detached({ ...weightWire, subject: { reference: 'Patient/tyra' } })
    const storedWeightOfStranger = stored({
      ...weightWire,
      id: 'o-1',
      subject: { reference: 'Patient/stranger' },
    })

    const facts = factsFor(weightOfTyra, exactMatches(storedWeightOfStranger), {
      patientOfRecord: PATIENT_MATCHED_TO_NONE,
    })

    // Act
    const suggestion = suggestRecord(facts)

    // Assert
    expect(suggestion).toEqual(
      Suggestion.make(Option.none(), reasonHoldingMatchesOf(facts.recordWithMatches))
    )
  })
})

/** A reason's tag, and for a certain match the differences and the values of the identifiers its merge adds. */
const changesOf = (reason: Suggestion.Reason): unknown =>
  reason._tag === 'MatchCertain'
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
    'should give rule 1, a certain match, the reason MatchCertain holding what the merge changes when %s',
    (_, resource, differences, identifiersAdded) => {
      // Arrange
      const facts = factsFor(resource, exactMatches(storedTyra))

      // Act
      const { reason } = suggestRecord(facts)

      // Assert
      expect(changesOf(reason)).toEqual({
        tag: 'MatchCertain',
        differences,
        identifiersAdded,
      })
    }
  )

  it('should give rule 1 the identifiers and differences against the server record with what an earlier record contributes to it applied', () => {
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
      tag: 'MatchCertain',
      differences: [],
      identifiersAdded: [],
    })
  })

  it('should give rule 2, a Patient whose one match is born another day, the reason MatchNotCertain', () => {
    // Arrange
    const bornAnotherDay = detached(tyraWire('tyra', { birthDate: '1950-06-07' }))
    const facts = factsFor(bornAnotherDay, exactMatches(storedTyra))

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(reasonHoldingMatchesOf(facts.recordWithMatches))
  })

  /** `facts`, their record matched to another of the import by name alone. */
  const matchingAnotherIncomingRecord = (facts: SuggestionFacts): SuggestionFacts => ({
    ...facts,
    recordWithMatches: RecordWithMatches.make({
      record: facts.recordWithMatches.record,
      matches: facts.recordWithMatches.matches,
      matchesWithIncomingRecords: [
        { incomingRecord: keyByBatchScopedKey('b.har/tyra'), basis: nameBasisGraded('probable') },
      ],
    }),
  })

  it('should give rule 3, a record that matches another of the import and none of the server’s, the reason MatchesIncomingRecords holding those matches, and no choice', () => {
    // Arrange
    const facts = matchingAnotherIncomingRecord(factsFor(tyra, ResourceMatch.NothingFound()))
    const { matchesWithIncomingRecords } = facts.recordWithMatches

    // Act
    const suggestion = suggestRecord(facts)

    // Assert
    expect(suggestion).toEqual({
      choice: Option.none(),
      reason: { _tag: 'MatchesIncomingRecords', matchesWithIncomingRecords },
    })
  })

  it('should suggest a record with a server match as though it matched no other record of the import', () => {
    // Arrange
    const facts = [exactMatches(storedTyra), probableFuzzyMatch].map((searchResult) =>
      factsFor(tyra, searchResult)
    )

    // Act
    const suggestions = facts.map(matchingAnotherIncomingRecord).map(suggestRecord)

    // Assert
    expect(suggestions).toEqual(facts.map(suggestRecord))
  })

  it('should give rule 4, a clinical record that names no patient, the reason NamesNoPatient', () => {
    // Arrange
    const facts = factsFor(weightNamingNoPatient, ResourceMatch.NothingFound())

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NamesNoPatient())
  })

  it('should give rule 2, a match by name only, the reason MatchNotCertain', () => {
    // Arrange
    const facts = factsFor(tyra, probableFuzzyMatch)

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(reasonHoldingMatchesOf(facts.recordWithMatches))
  })

  it('should give rule 5, a record nothing matches that names its patient or needs none, the reason NoMatch', () => {
    // Arrange
    const facts = factsFor(tyra, ResourceMatch.NothingFound())

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NoMatch())
  })

  it('should read the reason off the grades of the matches alone', () => {
    fc.assert(
      fc.property(tyraWithCandidatesArbitrary, (withCandidates) => {
        // Arrange
        const facts = factsFor(tyra, withCandidates.searchResult, {
          serverRecordUnderDerivedId: withCandidates.serverRecordUnderDerivedId,
        })
        const grades = facts.recordWithMatches.matches.map(ResourceMatch.gradeOf)
        const expectedTag = Match.value(grades.filter((grade) => grade === 'certain').length).pipe(
          Match.when(1, () => 'MatchCertain'),
          Match.orElse(() => (grades.length === 0 ? 'NoMatch' : 'MatchNotCertain'))
        )

        // Act
        const { reason } = suggestRecord(facts)

        // Assert
        expect(reason._tag).toBe(expectedTag)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('suggestRecord, merging into an existing record', () => {
  it('should only suggest merging into a server record the search found or the one under the derived id', () => {
    fc.assert(
      fc.property(tyraWithCandidatesArbitrary, (withCandidates) => {
        // Arrange
        const facts = factsFor(tyra, withCandidates.searchResult, {
          serverRecordUnderDerivedId: withCandidates.serverRecordUnderDerivedId,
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
