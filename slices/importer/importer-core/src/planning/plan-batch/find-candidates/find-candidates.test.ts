import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { MatchQuery, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Cause, Deferred, Effect, Exit, Match, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { IncomingRecord } from '../../../domain/index.ts'
import { countingMinter } from '../../../testing/import-plan.test-helpers.ts'
import {
  ANSWERS_AT_ONCE,
  copyOf,
  derivedId,
  detached,
  exitAgainst,
  NAMES,
  observationWire,
  prescriptionWire,
  type RequestKind,
  runAgainst,
  SOURCE,
  stored,
  tyraWire,
} from '../../../testing/plan-import.test-helpers.ts'
import {
  type RecordsWithCandidates,
  CandidateAnswers,
  FindCandidates,
  groupPlacedResources,
} from '../../index.ts'
import { attributeAnswers } from './attribute-answers.ts'
import { buildCandidateQueries } from './build-candidate-queries.ts'
import * as CandidateQueries from './candidate-queries.ts'
import * as ExternalReferenceLookups from './external-reference-lookups.ts'

/**
 * Covers Find candidates: the queries built, the answers attributed, and what
 * answers them: `FindCandidates.findCandidatesOnServer` against an in-memory
 * server, and `FindCandidates.nothingFound`.
 */

/** A search result as literal references, for a whole-value assertion: each exact match, each fuzzy match with its grade, or nothing. */
const searchResultSummaryOf = (searchResult: ResourceMatch.SearchResult): unknown =>
  Match.valueTags(searchResult, {
    ExactMatches: ({ resources }) => ({ exactly: resources.map(literalReferenceOf) }),
    FuzzyMatches: ({ matches }) => ({
      fuzzy: matches.map(({ resource, grade }) => [literalReferenceOf(resource), grade]),
    }),
    NothingFound: () => 'nothing',
  })

/** Records with candidates as literal references, for a whole-value assertion. */
const summaryOf = (recordsWithCandidates: RecordsWithCandidates.Type): unknown => ({
  records: recordsWithCandidates.records.map(
    ({ record, searchResult, serverRecordUnderDerivedId }) => ({
      record: IncomingRecord.titleOf(record),
      searchResult: searchResultSummaryOf(searchResult),
      serverRecordUnderDerivedId: Option.map(serverRecordUnderDerivedId, literalReferenceOf),
    })
  ),
  externalReferenceExactMatches: recordsWithCandidates.externalReferenceExactMatches.map(
    ([externalReference, resourcesFoundExactlyByIdentifier]) => ({
      externalReference: LogicalReference.key(externalReference),
      resourcesFoundExactlyByIdentifier: resourcesFoundExactlyByIdentifier.map(literalReferenceOf),
    })
  ),
})

/** A `FindCandidates.Type`'s answers as literal references, for a whole-value assertion. */
const answersSummaryOf = (answers: FindCandidates.Answers): unknown => ({
  candidateAnswers: answers.candidateAnswers.map(
    ({ searchResult, serverRecordUnderDerivedId }) => ({
      searchResult: searchResultSummaryOf(searchResult),
      serverRecordUnderDerivedId: Option.map(serverRecordUnderDerivedId, literalReferenceOf),
    })
  ),
  externalReferenceAnswers: answers.externalReferenceAnswers.map((resources) =>
    resources.map(literalReferenceOf)
  ),
})

/** The queries of `records` and `externalReferences`, as `planImport` builds them. */
const queriesOf = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
): {
  readonly candidateQueries: CandidateQueries.Type
  readonly externalReferenceQueries: readonly ExternalReferenceLookups.Query[]
} => ({
  candidateQueries: buildCandidateQueries(records),
  externalReferenceQueries: externalReferences.map(ExternalReferenceLookups.queryOf),
})

/** `FindCandidates.findCandidatesOnServer` asked about `records` and `externalReferences`. */
const findOnServer = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
): ReturnType<typeof FindCandidates.findCandidatesOnServer> => {
  const { candidateQueries, externalReferenceQueries } = queriesOf(records, externalReferences)
  return FindCandidates.findCandidatesOnServer(candidateQueries, externalReferenceQueries)
}

/**
 * Tyra, an Observation and a prescription naming Dr. Brown, whom no record
 * of the import carries: the records, and the import's external references.
 */
const sampleImport = (): {
  readonly records: readonly IncomingRecord.Type[]
  readonly external: readonly LogicalReference.Type[]
} => {
  const { records, recordReferences } = groupPlacedResources([
    copyOf(detached(tyraWire), 'tyra'),
    copyOf(detached(observationWire), 'a1c-1'),
    copyOf(detached(prescriptionWire), 'rx-1'),
  ])
  return { records, external: recordReferences.external }
}

/** The logical reference naming the `resourceType` record of `wire` by its key identifier. */
const referenceTo = (
  resourceType: 'Patient' | 'Practitioner',
  wire: object
): LogicalReference.Type =>
  LogicalReference.make(
    resourceType,
    Option.getOrThrow(DetachedResource.keyIdentifierOf(detached(wire)))
  )

const TYRA_REFERENCE = referenceTo('Patient', tyraWire)
const BROWN_REFERENCE = referenceTo('Practitioner', {
  resourceType: 'Practitioner',
  identifier: [{ system: NAMES, value: 'Dr. Brown' }],
})

const KEYLESS_BINARY = copyOf(
  detached({ resourceType: 'Binary', contentType: 'text/plain' }),
  'binary'
)

describe('buildCandidateQueries', () => {
  it('should give one search per record, and a read for each record whose id is derived', () => {
    // Arrange
    const records = groupPlacedResources([
      copyOf(detached(tyraWire), 'tyra'),
      KEYLESS_BINARY,
    ]).records

    // Act
    const queries = buildCandidateQueries(records)

    // Assert
    expect({
      records: queries.map(({ record, search, derivedLiteralReference }) => ({
        record: IncomingRecord.titleOf(record),
        search,
        derivedLiteralReference,
      })),
      reads: CandidateQueries.derivedLiteralReferencesOf(queries),
    }).toEqual({
      records: [
        {
          record: 'tyra',
          search: MatchQuery.fromResource(IncomingRecord.resourceOf(records[0])),
          derivedLiteralReference: Option.some(`Patient/${derivedId('Patient', 'tyra')}`),
        },
        {
          record: 'binary',
          search: MatchQuery.fromResource(IncomingRecord.resourceOf(records[1])),
          derivedLiteralReference: Option.none(),
        },
      ],
      reads: [`Patient/${derivedId('Patient', 'tyra')}`],
    })
  })
})

describe('ExternalReferenceLookups.queryOf', () => {
  it('should search for the target of the external reference by its identifier', () => {
    // Arrange / Act
    const query = ExternalReferenceLookups.queryOf(TYRA_REFERENCE)

    // Assert
    expect(query).toEqual({
      externalReference: TYRA_REFERENCE,
      search: MatchQuery.fromLogicalReference(TYRA_REFERENCE),
    })
  })
})

describe('attributeAnswers', () => {
  it('should give each record and each external reference the answer at its query’s position', () => {
    // Arrange
    const records = groupPlacedResources([
      copyOf(detached(tyraWire), 'tyra'),
      KEYLESS_BINARY,
      copyOf(detached(observationWire), 'a1c-1'),
    ]).records
    const { candidateQueries, externalReferenceQueries } = queriesOf(records, [BROWN_REFERENCE])
    const storedTyra = stored({ ...tyraWire, id: 'p-1' })
    const storedObservation = stored({ ...observationWire, id: 'o-1' })
    const storedBrown = stored({ resourceType: 'Practitioner', id: 'pr-1' })

    // Act
    const recordsWithCandidates = Effect.runSync(
      attributeAnswers(countingMinter(), candidateQueries, externalReferenceQueries, {
        candidateAnswers: [
          CandidateAnswers.makeRecordAnswer({
            searchResult: ResourceMatch.ExactMatches({ resources: [storedTyra] }),
            serverRecordUnderDerivedId: Option.none(),
          }),
          CandidateAnswers.makeRecordAnswer({
            searchResult: ResourceMatch.NothingFound(),
            serverRecordUnderDerivedId: Option.none(),
          }),
          CandidateAnswers.makeRecordAnswer({
            searchResult: ResourceMatch.NothingFound(),
            serverRecordUnderDerivedId: Option.some(storedObservation),
          }),
        ],
        externalReferenceAnswers: [[storedBrown]],
      })
    )

    // Assert
    expect(summaryOf(recordsWithCandidates)).toEqual({
      records: [
        {
          record: 'tyra',
          searchResult: { exactly: ['Patient/p-1'] },
          serverRecordUnderDerivedId: Option.none(),
        },
        { record: 'binary', searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
        {
          record: 'a1c-1',
          searchResult: 'nothing',
          serverRecordUnderDerivedId: Option.some('Observation/o-1'),
        },
      ],
      externalReferenceExactMatches: [
        {
          externalReference: LogicalReference.key(BROWN_REFERENCE),
          resourcesFoundExactlyByIdentifier: ['Practitioner/pr-1'],
        },
      ],
    })
  })

  it('should draw one id if saved as new, in plan order, for each record a server record sits under the provisional id of, and give every other record its provisional id', () => {
    // Arrange
    const records = groupPlacedResources([
      copyOf(detached(tyraWire), 'tyra'),
      KEYLESS_BINARY,
      copyOf(detached(observationWire), 'a1c-1'),
      copyOf(detached(prescriptionWire), 'rx-1'),
    ]).records
    const candidateQueries = buildCandidateQueries(records)
    const underDerivedId = (wire: object, id: string): CandidateAnswers.RecordAnswer =>
      CandidateAnswers.makeRecordAnswer({
        searchResult: ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.some(stored({ ...wire, id })),
      })
    const nothingThere = CandidateAnswers.makeRecordAnswer({
      searchResult: ResourceMatch.NothingFound(),
      serverRecordUnderDerivedId: Option.none(),
    })

    // Act
    const recordsWithCandidates = Effect.runSync(
      attributeAnswers(countingMinter(), candidateQueries, [], {
        candidateAnswers: [
          underDerivedId(tyraWire, 't-1'),
          nothingThere,
          nothingThere,
          underDerivedId(prescriptionWire, 'rx-1'),
        ],
        externalReferenceAnswers: [],
      })
    )

    // Assert
    expect(recordsWithCandidates.records.map(({ idIfSavedAsNew }) => idIfSavedAsNew)).toEqual([
      'minted-1',
      ...records.slice(1, 3).map((record) => IncomingRecord.provisionalIdOf(record).id),
      'minted-2',
    ])
  })
})

describe('FindCandidates.findCandidatesOnServer', () => {
  it('should match every record and every external reference in one batch of searches, and read every derived id in one batch', async () => {
    // Arrange
    const { records, external } = sampleImport()
    const storedResources = [
      stored({ ...tyraWire, id: 'p-1' }),
      stored({ ...observationWire, identifier: [], id: derivedId('Observation', 'a1c-1') }),
      stored({
        resourceType: 'Practitioner',
        id: 'pr-1',
        identifier: [{ system: NAMES, value: 'Dr. Brown' }],
      }),
    ]

    // Act
    const { result, requests } = await runAgainst(findOnServer(records, external), storedResources)

    // Assert
    expect({
      requests: [...requests].toSorted(),
      answers: answersSummaryOf(result),
    }).toEqual({
      requests: [
        `MedicationRequest ${SOURCE}|rx-1`,
        `Observation ${SOURCE}|a1c-1`,
        `Patient ${SOURCE}|tyra`,
        `Practitioner ${NAMES}|Dr. Brown`,
        `read Patient/${derivedId('Patient', 'tyra')}, Observation/${derivedId('Observation', 'a1c-1')}, MedicationRequest/${derivedId('MedicationRequest', 'rx-1')}`,
      ],
      answers: {
        candidateAnswers: [
          {
            searchResult: { exactly: ['Patient/p-1'] },
            serverRecordUnderDerivedId: Option.none(),
          },
          {
            searchResult: 'nothing',
            serverRecordUnderDerivedId: Option.some(
              `Observation/${derivedId('Observation', 'a1c-1')}`
            ),
          },
          { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
        ],
        externalReferenceAnswers: [['Practitioner/pr-1']],
      },
    })
  })

  it('should answer each record query with its search result and, when its id is derived, its own read, and each external reference query with its exact matches', async () => {
    // Arrange
    const records = groupPlacedResources([
      copyOf(detached(tyraWire), 'tyra'),
      KEYLESS_BINARY,
      copyOf(detached(observationWire), 'a1c-1'),
    ]).records
    const storedResources = [
      stored({ ...tyraWire, id: 'p-1' }),
      stored({ ...observationWire, identifier: [], id: derivedId('Observation', 'a1c-1') }),
      stored({
        resourceType: 'Practitioner',
        id: 'pr-1',
        identifier: [{ system: NAMES, value: 'Dr. Brown' }],
      }),
    ]

    // Act
    const { result } = await runAgainst(findOnServer(records, [BROWN_REFERENCE]), storedResources)

    // Assert
    expect(answersSummaryOf(result)).toEqual({
      candidateAnswers: [
        {
          searchResult: { exactly: ['Patient/p-1'] },
          serverRecordUnderDerivedId: Option.none(),
        },
        { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
        {
          searchResult: 'nothing',
          serverRecordUnderDerivedId: Option.some(
            `Observation/${derivedId('Observation', 'a1c-1')}`
          ),
        },
      ],
      externalReferenceAnswers: [['Practitioner/pr-1']],
    })
  })

  it('should read the derived id of a record found by identifier too', async () => {
    // Arrange
    const records = groupPlacedResources([copyOf(detached(tyraWire), 'tyra')]).records

    // Act
    const { requests } = await runAgainst(findOnServer(records, []), [
      stored({ ...tyraWire, id: 'p-1' }),
    ])

    // Assert
    expect([...requests].toSorted()).toEqual([
      `Patient ${SOURCE}|tyra`,
      `read Patient/${derivedId('Patient', 'tyra')}`,
    ])
  })

  it('should read no keyless record, whose provisional id is minted', async () => {
    // Arrange
    const records = groupPlacedResources([KEYLESS_BINARY]).records

    // Act
    const { result, requests } = await runAgainst(findOnServer(records, []), [])

    // Assert
    expect({ requests, answers: answersSummaryOf(result) }).toEqual({
      requests: [],
      answers: {
        candidateAnswers: [{ searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() }],
        externalReferenceAnswers: [],
      },
    })
  })

  it.each<{ readonly refused: RequestKind; readonly failure: string }>([
    { refused: 'search', failure: 'ResponseError' },
    { refused: 'read', failure: 'ResponseError' },
  ])(
    'should fail with $failure when the server refuses a $refused, rather than find nothing',
    async ({ refused, failure }) => {
      // Arrange
      const { records, external } = sampleImport()

      // Act
      const { exit } = await exitAgainst(findOnServer(records, external), [], {
        ...ANSWERS_AT_ONCE,
        refuses: Option.some(refused),
      })

      // Assert
      expect(
        Exit.match(exit, {
          onSuccess: () => Option.none(),
          onFailure: (cause) => Option.map(Cause.failureOption(cause), ({ _tag }) => _tag),
        })
      ).toEqual(Option.some(failure))
    }
  )

  it('should send the searches and the reads without either waiting for the other’s answer', async () => {
    // Arrange: a server that answers a search only once a read has been
    // sent, and a read only once a search has, so Find candidates finishes only if
    // it sends both before either is answered; should it ever wait, the
    // held answer gives up after a bound and says which came first
    const sent = {
      search: Effect.runSync(Deferred.make<void>()),
      read: Effect.runSync(Deferred.make<void>()),
    }
    const otherKind = { search: 'read', read: 'search' } as const
    const { records, external } = sampleImport()

    // Act
    const { exit, requests } = await exitAgainst(findOnServer(records, external), [], {
      ...ANSWERS_AT_ONCE,
      beforeAnswering: (kind) =>
        Effect.zipRight(
          Deferred.succeed(sent[kind], undefined),
          Deferred.await(sent[otherKind[kind]]).pipe(
            Effect.timeoutFail({
              duration: '500 millis',
              onTimeout: () =>
                new Error(`the ${kind} was answered before any ${otherKind[kind]} was sent`),
            }),
            Effect.orDie
          )
        ),
    })

    // Assert
    expect({
      ended: Exit.match(exit, {
        onSuccess: () => 'answered',
        onFailure: (cause) => Cause.pretty(cause),
      }),
      reads: requests.filter((request) => request.startsWith('read')).length,
    }).toEqual({
      ended: 'answered',
      reads: 1,
    })
  })
})

describe('FindCandidates.nothingFound', () => {
  it('should answer every record query and every external reference query with nothing found, in their order, and send nothing', async () => {
    // Arrange
    const { records, external } = sampleImport()

    // Act
    const { candidateQueries, externalReferenceQueries } = queriesOf(records, external)
    const answers = await Effect.runPromise(
      FindCandidates.nothingFound(candidateQueries, externalReferenceQueries)
    )

    // Assert
    expect(answersSummaryOf(answers)).toEqual({
      candidateAnswers: [
        { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
        { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
        { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
      ],
      externalReferenceAnswers: [[]],
    })
  })
})
