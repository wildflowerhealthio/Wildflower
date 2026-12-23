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
  OTHER_SOURCE,
  SOURCE,
  stored,
  tyraWithCandidatesArbitrary,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { withIdentityMatchesGradedAgainstPatient } from './grade-identity-matches.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'
import { type SuggestionFacts, suggestRecord } from './suggest-record.ts'

/** The Patient of the import a record names as its patient, beside its candidates; `None` when the import holds none. */
interface NamedPatient {
  readonly patientNamedByIncoming: Option.Option<RecordWithCandidates.Type>
}

/**
 * The facts of the record of `resource` with `searchResult`, nothing under
 * its derived id unless given, nothing taken earlier, its identity matches
 * graded against `patientNamedByIncoming` (`withIdentityMatchesGradedAgainstPatient`), no
 * Patient unless given.
 */
const factsFor = (
  resource: Parameters<typeof fileSetRecordOf>[0],
  searchResult: ResourceMatch.SearchResult,
  {
    serverRecordUnderDerivedId = Option.none(),
    patientNamedByIncoming = Option.none(),
    differencesMemo = DifferencesMemo.make([]),
    ...overrides
  }: Partial<Omit<SuggestionFacts, 'recordWithCandidates'>> &
    Partial<NamedPatient> & {
      readonly serverRecordUnderDerivedId?: Option.Option<FhirResourceWithId>
    } = {}
): SuggestionFacts => {
  const [record] = groupFileSetRecords([fileSetRecordOf(resource, 'record')]).records
  if (record === undefined) throw new Error('A resource makes a record')
  return {
    recordWithCandidates: withIdentityMatchesGradedAgainstPatient(
      differencesMemo,
      patientNamedByIncoming,
      RecordWithCandidates.make(countingMinter(), {
        record,
        searchResult,
        serverRecordUnderDerivedId,
      })
    ),
    isReferenced: false,
    accumulatedIntoExisting: MergeSequencesByExistingRecord.empty,
    differencesMemo,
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
        reason: 'IdentityMatchNotCertain',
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
      reason: 'IdentityMatchNotCertain',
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
      reason: 'IdentityMatchNotCertain',
      needsDecision: true,
      choice: Option.none(),
    })
  })
})

/** A reference naming the Patient `value` identifies under {@link SOURCE}. */
const patientNamedBy = (value: string): object => ({
  type: 'Patient',
  identifier: { system: SOURCE, value },
})

/** The weight Observation the import holds and the server's under one identifier, each with `subject`. */
const suggestedForWeight = (
  incomingSubject: object | undefined,
  storedSubject: object | undefined,
  overrides: Parameters<typeof factsFor>[2] = {}
): Suggestion.Type =>
  suggestRecord(
    factsFor(
      detached({ ...weightWire, subject: incomingSubject }),
      exactMatches(stored({ ...weightWire, id: 'o-1', subject: storedSubject })),
      overrides
    )
  )

describe('suggestRecord, an identity match graded as filed under another patient', () => {
  const undecidedAsNotCertain = {
    reason: 'IdentityMatchNotCertain',
    needsDecision: true,
    choice: Option.none(),
  }
  const merged = (use: string): object => ({
    reason: 'OneIdentityMatch',
    needsDecision: false,
    choice: Option.some({ use, fieldsTaken: [] }),
  })

  const fluShotWire = {
    resourceType: 'Immunization',
    identifier: [{ system: SOURCE, value: 'flu-shot' }],
    status: 'completed',
    vaccineCode: { text: 'Influenza' },
    occurrenceDateTime: '2026-01-02',
  }

  it.each([
    { field: 'subject', wire: weightWire },
    { field: 'patient', wire: fluShotWire },
  ])('should leave a record undecided when its $field names another patient', ({ field, wire }) => {
    // Arrange
    const incoming = detached({ ...wire, [field]: patientNamedBy('tyra') })
    const existing = stored({ ...wire, id: 's-1', [field]: patientNamedBy('stranger') })

    // Act
    const suggestion = suggestRecord(factsFor(incoming, exactMatches(existing)))

    // Assert
    expect(summaryOf(suggestion)).toEqual(undecidedAsNotCertain)
  })

  it.each([
    ['the server’s names none', patientNamedBy('tyra'), undefined],
    ['the server’s holds a display alone', patientNamedBy('tyra'), { display: 'Tyra Ashford' }],
    ['the import’s names none', undefined, patientNamedBy('tyra')],
    ['the import’s holds a display alone', { display: 'T. Ashford' }, patientNamedBy('tyra')],
    [
      'the server’s adds the literal and a display to the identifier the import’s names',
      patientNamedBy('tyra'),
      { ...patientNamedBy('tyra'), reference: 'Patient/p-1', display: 'Tyra Ashford' },
    ],
  ])('should merge a record, asking nothing, when %s', (_, incomingSubject, storedSubject) => {
    // Act
    const { reason } = suggestedForWeight(incomingSubject, storedSubject)

    // Assert
    expect(reason._tag).toBe('OneIdentityMatch')
  })

  it('should merge a record naming its patient by the literal of the import’s record of them, the server’s by the literal of that record’s identity match', () => {
    // Arrange
    const [tyraRecord] = groupFileSetRecords([
      fileSetRecordOf(tyra, 'tyra', 'a.har', { provisionalId: { _tag: 'Derived', id: 'p-new' } }),
    ]).records
    if (tyraRecord === undefined) throw new Error('A resource makes a record')
    const differencesMemo = DifferencesMemo.make([
      RecordWithCandidates.make(countingMinter(), {
        record: tyraRecord,
        searchResult: exactMatches(storedTyra),
        serverRecordUnderDerivedId: Option.none(),
      }),
    ])

    // Act
    const suggestions = ['Patient/p-1', 'Patient/p-stranger'].map((reference) =>
      summaryOf(
        suggestedForWeight({ reference: 'Patient/p-new' }, { reference }, { differencesMemo })
      )
    )

    // Assert
    expect(suggestions).toEqual([merged('Observation/o-1'), undecidedAsNotCertain])
  })

  /** The import's Tyra, born 1990-01-02 and keyed by `tyra`, as the Patient a record names, with `searchResult` found for her. */
  const tyraFoundAs = (searchResult: ResourceMatch.SearchResult): NamedPatient => ({
    patientNamedByIncoming: Option.some(factsFor(tyra, searchResult).recordWithCandidates),
  })
  /** A stored Tyra keyed by another source, under `p-1`. */
  const namesakeWire = { ...tyraWire('tyra-at-other', {}, OTHER_SOURCE), id: 'p-1' }
  const namesake = stored(namesakeWire)
  const matchedByName = tyraFoundAs(fuzzyMatches([namesake, 'probable']))
  const matchedPossibly = tyraFoundAs(fuzzyMatches([namesake, 'possible']))
  const matchedByIdentifier = tyraFoundAs(exactMatches(storedTyra))
  const bornAnotherDay = tyraFoundAs(
    exactMatches(stored({ ...tyraWire('tyra', { birthDate: '1950-06-07' }), id: 'p-1' }))
  )
  const namesakeByIdentifier = {
    type: 'Patient',
    identifier: { system: OTHER_SOURCE, value: 'tyra-at-other' },
  }

  it.each([
    ['the literal of her name match', matchedByName, { reference: 'Patient/p-1' }],
    ['an identifier her name match carries', matchedByName, namesakeByIdentifier],
    ['the literal of her identity match', matchedByIdentifier, { reference: 'Patient/p-1' }],
    [
      'her identity match, by a literal beside another identifier',
      matchedByIdentifier,
      { ...namesakeByIdentifier, reference: 'Patient/p-1' },
    ],
    ['the identifier the import names her by', matchedByName, patientNamedBy('tyra')],
    [
      'her identity match, by a literal that pins a version',
      matchedByIdentifier,
      { reference: 'Patient/p-1/_history/2' },
    ],
  ])(
    'should merge a record of Tyra’s when the server’s names %s',
    (_, tyraFound, storedSubject) => {
      // Act
      const { reason } = suggestedForWeight(patientNamedBy('tyra'), storedSubject, tyraFound)

      // Assert
      expect(reason._tag).toBe('OneIdentityMatch')
    }
  )

  it.each([
    ['a literal none of her matches is under', matchedByName, { reference: 'Patient/p-2' }],
    ['an identifier none of her matches carries', matchedByName, patientNamedBy('stranger')],
    [
      'anyone, by a literal, and she has no match',
      tyraFoundAs(ResourceMatch.NothingFound()),
      {
        reference: 'Patient/p-1',
      },
    ],
    ['the literal of a match only possible by name', matchedPossibly, { reference: 'Patient/p-1' }],
    ['an identifier a match only possible by name carries', matchedPossibly, namesakeByIdentifier],
    ['her match born another day', bornAnotherDay, { reference: 'Patient/p-1' }],
    [
      'her identity match’s id on a server that may be another, by an absolute URL',
      matchedByIdentifier,
      { reference: 'https://elsewhere.example/fhir/Patient/p-1' },
    ],
    [
      'her match born another day, by the identifier the two share',
      bornAnotherDay,
      patientNamedBy('tyra'),
    ],
  ])(
    'should leave a record of Tyra’s undecided when the server’s names %s',
    (_, tyraFound, storedSubject) => {
      // Act
      const suggestion = suggestedForWeight(patientNamedBy('tyra'), storedSubject, tyraFound)

      // Assert
      expect(summaryOf(suggestion)).toEqual(undecidedAsNotCertain)
    }
  )

  it.each([
    { order: 'first', idsInOrder: ['p-same-day', 'p-other-day'] },
    { order: 'last', idsInOrder: ['p-other-day', 'p-same-day'] },
  ])(
    'should leave a record of Tyra’s undecided when the server’s names its patient by a number two of her matches carry, one born another day, the one born her day found $order',
    ({ idsInOrder }) => {
      // Arrange
      const birthDates: Record<string, string> = {
        'p-same-day': '1990-01-02',
        'p-other-day': '1950-06-07',
      }
      const [first, second] = idsInOrder.map((id) =>
        stored({ ...tyraWire('tyra', { birthDate: birthDates[id] }), id })
      )
      if (first === undefined || second === undefined) throw new Error('Two stored Patients')

      // Act
      const suggestion = suggestedForWeight(
        patientNamedBy('tyra'),
        patientNamedBy('tyra'),
        tyraFoundAs(exactMatches(first, second))
      )

      // Assert
      expect(summaryOf(suggestion)).toEqual(undecidedAsNotCertain)
    }
  )

  it('should merge a record when the server’s names Tyra by the literal the import writes her under, though the server holds no Patient there', () => {
    // Arrange
    const tyraNotFound = factsFor(tyra, ResourceMatch.NothingFound()).recordWithCandidates
    const [provisionalLiteral] = tyraNotFound.record.provisionalLiterals

    // Act
    const suggestion = suggestedForWeight(
      { reference: provisionalLiteral },
      { reference: provisionalLiteral },
      { patientNamedByIncoming: Option.some(tyraNotFound) }
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual(merged('Observation/o-1'))
  })

  it('should leave a Patient undecided only when both state a birth date and they differ', () => {
    // Arrange
    const bornOn = (birthDate: string | undefined): object => tyraWire('tyra', { birthDate })
    const reasonFor = (incoming: string | undefined, existing: string | undefined): string =>
      suggestRecord(
        factsFor(
          detached(bornOn(incoming)),
          exactMatches(stored({ ...bornOn(existing), id: 'p-1' }))
        )
      ).reason._tag

    // Act
    const reasons = {
      another: reasonFor('1990-01-02', '1950-06-07'),
      same: reasonFor('1990-01-02', '1990-01-02'),
      onlyImport: reasonFor('1990-01-02', undefined),
      onlyServer: reasonFor(undefined, '1990-01-02'),
    }

    // Assert
    expect(reasons).toEqual({
      another: 'IdentityMatchNotCertain',
      same: 'OneIdentityMatch',
      onlyImport: 'OneIdentityMatch',
      onlyServer: 'OneIdentityMatch',
    })
  })

  it('should leave it undecided when the match is the server record under the derived id', () => {
    // Arrange
    const underDerivedId = stored({ ...weightWire, id: 'o-1', subject: patientNamedBy('stranger') })

    // Act
    const suggestion = suggestRecord(
      factsFor(
        detached({ ...weightWire, subject: patientNamedBy('tyra') }),
        ResourceMatch.NothingFound(),
        { serverRecordUnderDerivedId: Option.some(underDerivedId) }
      )
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual(undecidedAsNotCertain)
  })

  it('should merge a source file into the server’s of the same file, whoever either is filed on', () => {
    // Arrange
    const sourceFileOn = (subject: object): object => ({
      resourceType: 'DocumentReference',
      identifier: [{ system: SOURCE, value: 'file-hash' }],
      status: 'current',
      category: [{ coding: [formatRegistry.dicom.sourceFileFormat.coding] }],
      content: [],
      subject,
    })

    // Act
    const suggestion = suggestRecord(
      factsFor(
        detached(sourceFileOn(patientNamedBy('tyra'))),
        exactMatches(stored({ ...sourceFileOn(patientNamedBy('stranger')), id: 'd-1' }))
      )
    )

    // Assert
    expect(summaryOf(suggestion)).toEqual(merged('DocumentReference/d-1'))
  })

  it('property: should ask exactly when the two name different patients, whatever else differs', () => {
    const patientValue = fc.constantFrom('tyra', 'stranger')
    const status = fc.constantFrom('final', 'amended', 'preliminary')
    const side = fc.record({ patient: patientValue, status })
    fc.assert(
      fc.property(side, side, (ofImport, ofServer) => {
        // Arrange
        const wireOf = ({ patient, status: said }: typeof ofImport): object => ({
          ...weightWire,
          status: said,
          subject: patientNamedBy(patient),
        })

        // Act
        const suggestion = suggestRecord(
          factsFor(
            detached(wireOf(ofImport)),
            exactMatches(stored({ ...wireOf(ofServer), id: 'o-1' }))
          )
        )

        // Assert
        expect(summaryOf(suggestion)).toEqual(
          ofImport.patient === ofServer.patient ? merged('Observation/o-1') : undecidedAsNotCertain
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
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
    'should give rule 1, a certain identity match, the reason OneIdentityMatch holding what the merge changes when %s',
    (_, resource, differences, identifiersAdded) => {
      // Arrange
      const facts = factsFor(resource, exactMatches(storedTyra))

      // Act
      const { reason } = suggestRecord(facts)

      // Assert
      expect(changesOf(reason)).toEqual({ tag: 'OneIdentityMatch', differences, identifiersAdded })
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
      tag: 'OneIdentityMatch',
      differences: [],
      identifiersAdded: [],
    })
  })

  it('should give rule 2, an identity match that is not certain, the reason IdentityMatchNotCertain', () => {
    // Arrange
    const bornAnotherDay = detached(tyraWire('tyra', { birthDate: '1950-06-07' }))

    // Act
    const { reason } = suggestRecord(factsFor(bornAnotherDay, exactMatches(storedTyra)))

    // Assert
    expect(reason).toEqual(Suggestion.IdentityMatchNotCertain())
  })

  it('should give rule 3, a clinical record that names no patient, the reason NamesNoPatient', () => {
    // Arrange
    const facts = factsFor(weightNamingNoPatient, ResourceMatch.NothingFound())

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NamesNoPatient())
  })

  it('should give rule 4, no fuzzy match that counts, the reason NoMatch', () => {
    // Arrange
    const facts = factsFor(tyra, fuzzyMatches([storedTyra, 'possible']), {
      isReferenced: true,
    })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NoMatch())
  })

  it('should give rule 5, a fuzzy match of a referenced record, the reason NameMatchReferenced', () => {
    // Arrange
    const facts = factsFor(tyra, probableFuzzyMatch, { isReferenced: true })

    // Act
    const { reason } = suggestRecord(facts)

    // Assert
    expect(reason).toEqual(Suggestion.NameMatchReferenced())
  })

  it('should give rule 6, a fuzzy match of a record nothing references, the reason NameMatchNotReferenced', () => {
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
