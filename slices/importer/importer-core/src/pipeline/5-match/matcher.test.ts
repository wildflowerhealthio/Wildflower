import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Cause, Deferred, Effect, Exit, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import * as IncomingRecord from '../4-group/incoming-record.ts'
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
} from '../plan/plan-import.test-helpers.ts'
import { attributeAnswers } from './attribute-answers.ts'
import { buildMatchQueries } from './build-match-queries.ts'
import * as MatchQueries from './match-queries.ts'
import type * as MatchedRecords from './matched-records.ts'
import { matchAgainstServer, noServer } from './matcher.ts'

/**
 * Covers Match: its three parts (the queries built, the server asked, the
 * answers attributed) and its two implementations, against an in-memory
 * server and against none.
 */

/** Matched records as literal references, for a whole-value assertion. */
const summaryOf = (matchedRecords: MatchedRecords.Type): unknown => ({
  records: matchedRecords.records.map(({ record, candidates, serverRecordUnderDerivedId }) => ({
    record: IncomingRecord.titleOf(record),
    candidates: candidates.map(({ resource, grade, by }) => [
      literalReferenceOf(resource),
      grade,
      by,
    ]),
    serverRecordUnderDerivedId: Option.map(serverRecordUnderDerivedId, literalReferenceOf),
  })),
  externalReferences: matchedRecords.externalReferences.map(
    ({ externalReference, candidates }) => ({
      externalReference: LogicalReference.key(externalReference),
      candidates: candidates.map(({ resource }) => literalReferenceOf(resource)),
    })
  ),
})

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

describe('buildMatchQueries', () => {
  it('should give one search per record and per external reference, and a read for each record whose id is derived', () => {
    // Arrange
    const records = groupPlacedResources([
      copyOf(detached(tyraWire), 'tyra'),
      KEYLESS_BINARY,
    ]).records

    // Act
    const queries = buildMatchQueries(records, [TYRA_REFERENCE])

    // Assert
    expect({
      records: queries.records.map(({ record, derivedIdRead }) => ({
        record: IncomingRecord.titleOf(record),
        derivedIdRead,
      })),
      externalReferences: queries.externalReferences.map(({ externalReference }) =>
        LogicalReference.key(externalReference)
      ),
      searches: MatchQueries.searchesOf(queries),
      reads: MatchQueries.derivedIdReadsOf(queries),
    }).toEqual({
      records: [
        { record: 'tyra', derivedIdRead: Option.some(`Patient/${derivedId('Patient', 'tyra')}`) },
        { record: 'binary', derivedIdRead: Option.none() },
      ],
      externalReferences: [LogicalReference.key(TYRA_REFERENCE)],
      searches: [
        ...records.map((record) => MatchQuery.fromResource(IncomingRecord.resourceOf(record))),
        MatchQuery.fromLogicalReference(TYRA_REFERENCE),
      ],
      reads: [`Patient/${derivedId('Patient', 'tyra')}`],
    })
  })
})

describe('attributeAnswers', () => {
  it('should give each record its search’s candidates and, when its id is derived, the next read, and each external reference the searches after the records’', () => {
    // Arrange
    const records = groupPlacedResources([
      copyOf(detached(tyraWire), 'tyra'),
      KEYLESS_BINARY,
      copyOf(detached(observationWire), 'a1c-1'),
    ]).records
    const queries = buildMatchQueries(records, [BROWN_REFERENCE])
    const storedTyra = stored({ ...tyraWire, id: 'p-1' })
    const storedObservation = stored({ ...observationWire, id: 'o-1' })
    const storedBrown = stored({ resourceType: 'Practitioner', id: 'pr-1' })

    // Act
    const matched = attributeAnswers(queries, {
      candidates: [
        [{ resource: storedTyra, grade: 'certain', by: 'identifier' }],
        [],
        [],
        [{ resource: storedBrown, grade: 'certain', by: 'identifier' }],
      ],
      serverRecordsUnderDerivedIds: [Option.none(), Option.some(storedObservation)],
    })

    // Assert
    expect(summaryOf(matched)).toEqual({
      records: [
        {
          record: 'tyra',
          candidates: [['Patient/p-1', 'certain', 'identifier']],
          serverRecordUnderDerivedId: Option.none(),
        },
        { record: 'binary', candidates: [], serverRecordUnderDerivedId: Option.none() },
        {
          record: 'a1c-1',
          candidates: [],
          serverRecordUnderDerivedId: Option.some('Observation/o-1'),
        },
      ],
      externalReferences: [
        {
          externalReference: LogicalReference.key(BROWN_REFERENCE),
          candidates: ['Practitioner/pr-1'],
        },
      ],
    })
  })

  it.each([
    {
      what: 'a search answer short',
      searches: 3,
      reads: 2,
      thrown: 'asked 4 searches and got 3 answers',
    },
    {
      what: 'a search answer over',
      searches: 5,
      reads: 2,
      thrown: 'asked 4 searches and got 5 answers',
    },
    {
      what: 'no read answer',
      searches: 4,
      reads: 0,
      thrown: 'asked 2 derived-id reads and got 0 answers',
    },
    {
      what: 'a read answer over',
      searches: 4,
      reads: 3,
      thrown: 'asked 2 derived-id reads and got 3 answers',
    },
  ])('should throw, rather than find nothing, given $what', ({ searches, reads, thrown }) => {
    // Arrange: three records, two of them with a derived id, and one external reference
    const queries = buildMatchQueries(
      groupPlacedResources([
        copyOf(detached(tyraWire), 'tyra'),
        KEYLESS_BINARY,
        copyOf(detached(observationWire), 'a1c-1'),
      ]).records,
      [BROWN_REFERENCE]
    )

    // Act
    const attribute = (): unknown =>
      attributeAnswers(queries, {
        candidates: Array.from({ length: searches }, () => []),
        serverRecordsUnderDerivedIds: Array.from({ length: reads }, () => Option.none()),
      })

    // Assert
    expect(attribute).toThrow(thrown)
  })
})

describe('matchAgainstServer', () => {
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
    const { result, requests } = await runAgainst(
      matchAgainstServer(records, external),
      storedResources
    )

    // Assert
    expect({
      requests: [...requests].toSorted(),
      matched: summaryOf(result),
    }).toEqual({
      requests: [
        `MedicationRequest ${SOURCE}|rx-1`,
        `Observation ${SOURCE}|a1c-1`,
        `Patient ${SOURCE}|tyra`,
        `Practitioner ${NAMES}|Dr. Brown`,
        `read Patient/${derivedId('Patient', 'tyra')}, Observation/${derivedId('Observation', 'a1c-1')}, MedicationRequest/${derivedId('MedicationRequest', 'rx-1')}`,
      ],
      matched: {
        records: [
          {
            record: 'tyra',
            candidates: [['Patient/p-1', 'certain', 'identifier']],
            serverRecordUnderDerivedId: Option.none(),
          },
          {
            record: 'a1c-1',
            candidates: [],
            serverRecordUnderDerivedId: Option.some(
              `Observation/${derivedId('Observation', 'a1c-1')}`
            ),
          },
          { record: 'rx-1', candidates: [], serverRecordUnderDerivedId: Option.none() },
        ],
        externalReferences: [
          {
            externalReference: LogicalReference.key(BROWN_REFERENCE),
            candidates: ['Practitioner/pr-1'],
          },
        ],
      },
    })
  })

  it('should read the derived id of a record found by identifier too', async () => {
    // Arrange
    const records = groupPlacedResources([copyOf(detached(tyraWire), 'tyra')]).records

    // Act
    const { requests } = await runAgainst(matchAgainstServer(records, []), [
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
    const { result, requests } = await runAgainst(matchAgainstServer(records, []), [])

    // Assert
    expect({ requests, matched: summaryOf(result) }).toEqual({
      requests: [],
      matched: {
        records: [{ record: 'binary', candidates: [], serverRecordUnderDerivedId: Option.none() }],
        externalReferences: [],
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
      const { exit } = await exitAgainst(matchAgainstServer(records, external), [], {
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
    // sent, and a read only once a search has, so Match finishes only if
    // it sends both before either is answered; should it ever wait, the
    // held answer gives up after a bound and says which came first
    const sent = {
      search: Effect.runSync(Deferred.make<void>()),
      read: Effect.runSync(Deferred.make<void>()),
    }
    const otherKind = { search: 'read', read: 'search' } as const
    const { records, external } = sampleImport()

    // Act
    const { exit, requests } = await exitAgainst(matchAgainstServer(records, external), [], {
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
        onSuccess: () => 'matched',
        onFailure: (cause) => Cause.pretty(cause),
      }),
      reads: requests.filter((request) => request.startsWith('read')).length,
    }).toEqual({
      ended: 'matched',
      reads: 1,
    })
  })
})

describe('noServer', () => {
  it('should give one record with nothing found per record and one entry with no candidate per external reference, in their order, and send nothing', async () => {
    // Arrange
    const { records, external } = sampleImport()

    // Act
    const matched = await Effect.runPromise(noServer(records, external))

    // Assert
    expect(summaryOf(matched)).toEqual({
      records: [
        { record: 'tyra', candidates: [], serverRecordUnderDerivedId: Option.none() },
        { record: 'a1c-1', candidates: [], serverRecordUnderDerivedId: Option.none() },
        { record: 'rx-1', candidates: [], serverRecordUnderDerivedId: Option.none() },
      ],
      externalReferences: [
        {
          externalReference: LogicalReference.key(BROWN_REFERENCE),
          candidates: [],
        },
      ],
    })
  })
})
