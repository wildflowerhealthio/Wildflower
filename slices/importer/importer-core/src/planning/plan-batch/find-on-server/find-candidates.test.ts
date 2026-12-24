import {
  BatchReadAnsweredAnotherResource,
  MatchQuery,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Cause, Deferred, Effect, Exit, Match, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { IncomingRecord, IncomingResource, RecordDesignation } from '../../../domain/index.ts'
import {
  countingMinter,
  derivedId,
  detached,
  fileSetRecordOf,
  observationWire,
  samplePrescriptionWire,
  sampleTyraWire,
  SOURCE,
  stored,
} from '../../../testing/import-plan.test-helpers.ts'
import {
  ANSWERS_AT_ONCE,
  exitAgainst,
  exitAgainstWires,
  type RequestKind,
  runAgainst,
} from '../../../testing/plan-import.test-helpers.ts'
import { FindCandidates } from '../../index.ts'
import { groupFileSetRecords } from '../group-file-set-records.ts'
import { assignCandidateAnswers } from './assign-answers.ts'
import { buildCandidateQueries } from './build-candidate-queries.ts'
import * as CandidateAnswers from './candidate-answers.ts'
import * as CandidateQueries from './candidate-queries.ts'
import type * as RecordsWithCandidates from './records-with-candidates.ts'
import { StoredRecordUnreadable } from './stored-record-unreadable.ts'

/**
 * Covers Find candidates: the queries built, the answers assigned, and what
 * answers them: `FindCandidates.findCandidatesOnServer` against an in-memory
 * server, and `FindCandidates.nothingFound`.
 */

/** A search result as literal references, for a whole-value assertion: each exact match, each fuzzy match with its grade, or nothing. */
const searchResultSummaryOf = (searchResult: ResourceMatch.SearchResult): unknown =>
  Match.valueTags(searchResult, {
    ExactMatches: ({ resources }) => ({ exactly: resources.map(literalReferenceOf) }),
    FuzzyMatches: ({ matches }) => ({
      fuzzy: matches.map((gradedMatch) => [
        literalReferenceOf(gradedMatch.resource),
        ResourceMatch.gradeOf(gradedMatch),
      ]),
    }),
    NothingFound: () => 'nothing',
  })

/** Records with candidates as literal references, for a whole-value assertion. */
const summaryOf = (recordsWithCandidates: RecordsWithCandidates.Type): unknown =>
  recordsWithCandidates.map(({ record, searchResult, serverRecordUnderDerivedId }) => ({
    record: RecordDesignation.designationOf(record),
    searchResult: searchResultSummaryOf(searchResult),
    serverRecordUnderDerivedId: Option.map(serverRecordUnderDerivedId, literalReferenceOf),
  }))

/** A `FindCandidates.Type`'s answers as literal references, for a whole-value assertion. */
const answersSummaryOf = (answers: CandidateAnswers.Type): unknown =>
  answers.map(({ searchResult, serverRecordUnderDerivedId }) => ({
    searchResult: searchResultSummaryOf(searchResult),
    serverRecordUnderDerivedId: Option.map(serverRecordUnderDerivedId, literalReferenceOf),
  }))

/** `FindCandidates.findCandidatesOnServer` asked about `records`. */
const findOnServer = (
  records: readonly IncomingRecord.Type[]
): ReturnType<typeof FindCandidates.findCandidatesOnServer> =>
  FindCandidates.findCandidatesOnServer(buildCandidateQueries(records))

/** Tyra, an Observation and a prescription naming Dr. Brown, whom no record of the import carries. */
const sampleRecords = (): readonly IncomingRecord.Type[] =>
  groupFileSetRecords([
    fileSetRecordOf(detached(sampleTyraWire), 'tyra'),
    fileSetRecordOf(detached(observationWire), 'a1c-1'),
    fileSetRecordOf(detached(samplePrescriptionWire), 'rx-1'),
  ]).records

const KEYLESS_BINARY = fileSetRecordOf(
  detached({ resourceType: 'Binary', contentType: 'text/plain' }),
  'binary'
)

describe('buildCandidateQueries', () => {
  it('should give one search per record, and a read for each record whose id is derived', () => {
    // Arrange
    const records = groupFileSetRecords([
      fileSetRecordOf(detached(sampleTyraWire), 'tyra'),
      KEYLESS_BINARY,
    ]).records

    // Act
    const queries = buildCandidateQueries(records)

    // Assert
    expect({
      records: queries.map(({ record, search, derivedLiteralReference }) => ({
        record: RecordDesignation.designationOf(record),
        search,
        derivedLiteralReference,
      })),
      reads: CandidateQueries.derivedLiteralReferencesOf(queries),
    }).toEqual({
      records: [
        {
          record: 'tyra',
          search: MatchQuery.fromResource(IncomingResource.resourceOf(records[0])),
          derivedLiteralReference: Option.some(`Patient/${derivedId('Patient', 'tyra')}`),
        },
        {
          record: 'binary',
          search: MatchQuery.fromResource(IncomingResource.resourceOf(records[1])),
          derivedLiteralReference: Option.none(),
        },
      ],
      reads: [`Patient/${derivedId('Patient', 'tyra')}`],
    })
  })
})

describe('assignCandidateAnswers', () => {
  it('should assign each record the answer at its query’s position', () => {
    // Arrange
    const records = groupFileSetRecords([
      fileSetRecordOf(detached(sampleTyraWire), 'tyra'),
      KEYLESS_BINARY,
      fileSetRecordOf(detached(observationWire), 'a1c-1'),
    ]).records
    const candidateQueries = buildCandidateQueries(records)
    const storedTyra = stored({ ...sampleTyraWire, id: 'p-1' })
    const storedObservation = stored({ ...observationWire, id: 'o-1' })

    // Act
    const recordsWithCandidates = Effect.runSync(
      assignCandidateAnswers(countingMinter(), candidateQueries, [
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
      ])
    )

    // Assert
    expect(summaryOf(recordsWithCandidates)).toEqual([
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
    ])
  })

  it('should draw one id if saved as new, in plan order, for each record a server record sits under the provisional id of, and give every other record its provisional id', () => {
    // Arrange
    const records = groupFileSetRecords([
      fileSetRecordOf(detached(sampleTyraWire), 'tyra'),
      KEYLESS_BINARY,
      fileSetRecordOf(detached(observationWire), 'a1c-1'),
      fileSetRecordOf(detached(samplePrescriptionWire), 'rx-1'),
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
      assignCandidateAnswers(countingMinter(), candidateQueries, [
        underDerivedId(sampleTyraWire, 't-1'),
        nothingThere,
        nothingThere,
        underDerivedId(samplePrescriptionWire, 'rx-1'),
      ])
    )

    // Assert
    expect(recordsWithCandidates.map(({ idIfSavedAsNew }) => idIfSavedAsNew)).toEqual([
      'minted-1',
      ...records.slice(1, 3).map((record) => IncomingRecord.provisionalIdOf(record).id),
      'minted-2',
    ])
  })
})

describe('FindCandidates.findCandidatesOnServer', () => {
  it('should match every record in one batch of searches, one search per type, and read every derived id in one batch', async () => {
    // Arrange
    const secondObservationWire = {
      ...observationWire,
      identifier: [{ system: SOURCE, value: 'a1c-2' }],
    }
    const records = groupFileSetRecords([
      fileSetRecordOf(detached(sampleTyraWire), 'tyra'),
      fileSetRecordOf(detached(observationWire), 'a1c-1'),
      fileSetRecordOf(detached(secondObservationWire), 'a1c-2'),
      fileSetRecordOf(detached(samplePrescriptionWire), 'rx-1'),
    ]).records
    const storedResources = [
      stored({ ...sampleTyraWire, id: 'p-1' }),
      stored({ ...observationWire, identifier: [], id: derivedId('Observation', 'a1c-1') }),
      stored({ ...secondObservationWire, id: 'o-2' }),
    ]

    // Act
    const { result, requests } = await runAgainst(findOnServer(records), storedResources)

    // Assert
    expect({
      requests: [...requests].toSorted(),
      answers: answersSummaryOf(result),
    }).toEqual({
      requests: [
        `MedicationRequest ${SOURCE}|rx-1`,
        `Observation ${SOURCE}|a1c-1,${SOURCE}|a1c-2`,
        `Patient ${SOURCE}|tyra`,
        `read Patient/${derivedId('Patient', 'tyra')}, Observation/${derivedId('Observation', 'a1c-1')}, Observation/${derivedId('Observation', 'a1c-2')}, MedicationRequest/${derivedId('MedicationRequest', 'rx-1')}`,
      ],
      answers: [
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
        {
          searchResult: { exactly: ['Observation/o-2'] },
          serverRecordUnderDerivedId: Option.none(),
        },
        { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
      ],
    })
  })

  it('should answer each record query with its search result and, when its id is derived, its own read', async () => {
    // Arrange
    const records = groupFileSetRecords([
      fileSetRecordOf(detached(sampleTyraWire), 'tyra'),
      KEYLESS_BINARY,
      fileSetRecordOf(detached(observationWire), 'a1c-1'),
    ]).records
    const storedResources = [
      stored({ ...sampleTyraWire, id: 'p-1' }),
      stored({ ...observationWire, identifier: [], id: derivedId('Observation', 'a1c-1') }),
    ]

    // Act
    const { result } = await runAgainst(findOnServer(records), storedResources)

    // Assert
    expect(answersSummaryOf(result)).toEqual([
      {
        searchResult: { exactly: ['Patient/p-1'] },
        serverRecordUnderDerivedId: Option.none(),
      },
      { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
      {
        searchResult: 'nothing',
        serverRecordUnderDerivedId: Option.some(`Observation/${derivedId('Observation', 'a1c-1')}`),
      },
    ])
  })

  it('should read the derived id of a record found by identifier too', async () => {
    // Arrange
    const records = groupFileSetRecords([fileSetRecordOf(detached(sampleTyraWire), 'tyra')]).records

    // Act
    const { requests } = await runAgainst(findOnServer(records), [
      stored({ ...sampleTyraWire, id: 'p-1' }),
    ])

    // Assert
    expect([...requests].toSorted()).toEqual([
      `Patient ${SOURCE}|tyra`,
      `read Patient/${derivedId('Patient', 'tyra')}`,
    ])
  })

  it('should read no keyless record, whose provisional id is minted', async () => {
    // Arrange
    const records = groupFileSetRecords([KEYLESS_BINARY]).records

    // Act
    const { result, requests } = await runAgainst(findOnServer(records), [])

    // Assert
    expect({ requests, answers: answersSummaryOf(result) }).toEqual({
      requests: [],
      answers: [{ searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() }],
    })
  })

  it.each<{ readonly refused: RequestKind; readonly failure: string }>([
    { refused: 'search', failure: 'ResponseError' },
    { refused: 'read', failure: 'ResponseError' },
  ])(
    'should fail with $failure when the server refuses a $refused, rather than find nothing',
    async ({ refused, failure }) => {
      // Arrange
      // Act
      const { exit } = await exitAgainst(findOnServer(sampleRecords()), [], {
        ...ANSWERS_AT_ONCE,
        refuses: Option.some({ kind: refused, status: 500 }),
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

  it('should fail when the server answers the read of a derived id with a resource under another id, rather than find nothing under it', async () => {
    // Arrange — a server that answers every read with the Tyra stored as p-1
    const records = groupFileSetRecords([fileSetRecordOf(detached(sampleTyraWire), 'tyra')]).records

    // Act
    const { exit } = await exitAgainst(
      findOnServer(records),
      [stored({ ...sampleTyraWire, id: 'p-1' })],
      {
        ...ANSWERS_AT_ONCE,
        answeredLiteralReferenceOf: () => 'Patient/p-1',
      }
    )

    // Assert
    expect(
      Exit.match(exit, {
        onSuccess: () => Option.none(),
        onFailure: Cause.failureOption,
      })
    ).toEqual(
      Option.some(
        new BatchReadAnsweredAnotherResource({
          literalReference: `Patient/${derivedId('Patient', 'tyra')}`,
          answeredLiteralReference: 'Patient/p-1',
        })
      )
    )
  })

  it.each<{ readonly answeredBy: string; readonly storedId: string }>([
    { answeredBy: 'the name stage’s search, on the same birth date', storedId: 'ann' },
    { answeredBy: 'the read of the derived id', storedId: derivedId('Patient', 'tyra') },
  ])(
    'should fail naming a stored Patient the client cannot read when $answeredBy answers with it, rather than find nothing',
    async ({ storedId }) => {
      // Arrange — Ann Zed, born the day Tyra was, stored with a gender
      // FHIR does not have, which the narrowed schema refuses
      const records = groupFileSetRecords([
        fileSetRecordOf(detached(sampleTyraWire), 'tyra'),
      ]).records
      const unreadableAnn = {
        resourceType: 'Patient',
        id: storedId,
        name: [{ family: 'Zed', given: ['Ann'] }],
        birthDate: '1990-01-02',
        gender: 'banana',
      }

      // Act
      const { exit } = await exitAgainstWires(
        findOnServer(records),
        [unreadableAnn],
        ANSWERS_AT_ONCE
      )

      // Assert
      expect(
        Exit.match(exit, {
          onSuccess: () => Option.none(),
          onFailure: Cause.failureOption,
        })
      ).toEqual(Option.some(new StoredRecordUnreadable({ storedLiteral: `Patient/${storedId}` })))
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
    // Act
    const { exit, requests } = await exitAgainst(findOnServer(sampleRecords()), [], {
      ...ANSWERS_AT_ONCE,
      beforeAnswering: (kind) =>
        kind === 'write'
          ? Effect.dieMessage('Find candidates sent a write')
          : Effect.zipRight(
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
  it('should answer every record query with nothing found, in their order, and send nothing', async () => {
    // Arrange
    const candidateQueries = buildCandidateQueries(sampleRecords())

    // Act
    const answers = await Effect.runPromise(FindCandidates.nothingFound(candidateQueries))

    // Assert
    expect(answersSummaryOf(answers)).toEqual([
      { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
      { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
      { searchResult: 'nothing', serverRecordUnderDerivedId: Option.none() },
    ])
  })
})
