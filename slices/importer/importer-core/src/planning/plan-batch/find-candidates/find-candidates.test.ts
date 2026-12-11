import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Cause, Deferred, Effect, Exit, Option } from 'effect'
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
import { groupPlacedResources } from '../group-placed-resources.ts'
import { attributeAnswers } from './attribute-answers.ts'
import { buildCandidateQueries } from './build-candidate-queries.ts'
import * as CandidateAnswers from './candidate-answers.ts'
import * as CandidateQueries from './candidate-queries.ts'
import { findCandidatesOnServer, noServer } from './find-candidates.ts'
import type * as RecordsWithCandidates from './records-with-candidates.ts'

/**
 * Covers Find candidates: the queries built, the answers attributed, and the two
 * `FindCandidates` that answer them, against an in-memory server and against none.
 */

/** Records with candidates as literal references, for a whole-value assertion. */
const summaryOf = (recordsWithCandidates: RecordsWithCandidates.Type): unknown => ({
  records: recordsWithCandidates.records.map(
    ({ record, candidates, serverRecordUnderDerivedId }) => ({
      record: IncomingRecord.titleOf(record),
      candidates: candidates.map(({ resource, grade, by }) => [
        literalReferenceOf(resource),
        grade,
        by,
      ]),
      serverRecordUnderDerivedId: Option.map(serverRecordUnderDerivedId, literalReferenceOf),
    })
  ),
  externalReferences: recordsWithCandidates.externalReferences.map(
    ({ externalReference, candidates }) => ({
      externalReference: LogicalReference.key(externalReference),
      candidates: candidates.map(({ resource }) => literalReferenceOf(resource)),
    })
  ),
})

/** Candidate answers as literal references, for a whole-value assertion. */
const answersSummaryOf = (answers: CandidateAnswers.Type): unknown => ({
  records: answers.records.map(({ candidates, serverRecordUnderDerivedId }) => ({
    candidates: candidates.map(({ resource, grade, by }) => [
      literalReferenceOf(resource),
      grade,
      by,
    ]),
    serverRecordUnderDerivedId: Option.map(serverRecordUnderDerivedId, literalReferenceOf),
  })),
  externalReferences: answers.externalReferences.map((candidates) =>
    candidates.map(({ resource }) => literalReferenceOf(resource))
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

describe('buildCandidateQueries', () => {
  it('should give one search per record and per external reference, and a read for each record whose id is derived', () => {
    // Arrange
    const records = groupPlacedResources([
      copyOf(detached(tyraWire), 'tyra'),
      KEYLESS_BINARY,
    ]).records

    // Act
    const queries = buildCandidateQueries(records, [TYRA_REFERENCE])

    // Assert
    expect({
      records: queries.records.map(({ record, derivedLiteralReference }) => ({
        record: IncomingRecord.titleOf(record),
        derivedLiteralReference,
      })),
      externalReferences: queries.externalReferences.map(({ externalReference }) =>
        LogicalReference.key(externalReference)
      ),
      searches: CandidateQueries.searchesOf(queries),
      reads: CandidateQueries.derivedLiteralReferencesOf(queries),
    }).toEqual({
      records: [
        {
          record: 'tyra',
          derivedLiteralReference: Option.some(`Patient/${derivedId('Patient', 'tyra')}`),
        },
        { record: 'binary', derivedLiteralReference: Option.none() },
      ],
      externalReferences: [LogicalReference.key(TYRA_REFERENCE)],
      searches: {
        records: records.map((record) =>
          MatchQuery.fromResource(IncomingRecord.resourceOf(record))
        ),
        externalReferences: [MatchQuery.fromLogicalReference(TYRA_REFERENCE)],
      },
      reads: [`Patient/${derivedId('Patient', 'tyra')}`],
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
    const queries = buildCandidateQueries(records, [BROWN_REFERENCE])
    const storedTyra = stored({ ...tyraWire, id: 'p-1' })
    const storedObservation = stored({ ...observationWire, id: 'o-1' })
    const storedBrown = stored({ resourceType: 'Practitioner', id: 'pr-1' })

    // Act
    const recordsWithCandidates = Effect.runSync(
      attributeAnswers(
        countingMinter(),
        queries,
        CandidateAnswers.make({
          records: [
            CandidateAnswers.makeRecordAnswer({
              candidates: [{ resource: storedTyra, grade: 'certain', by: 'identifier' }],
              serverRecordUnderDerivedId: Option.none(),
            }),
            CandidateAnswers.makeRecordAnswer({
              candidates: [],
              serverRecordUnderDerivedId: Option.none(),
            }),
            CandidateAnswers.makeRecordAnswer({
              candidates: [],
              serverRecordUnderDerivedId: Option.some(storedObservation),
            }),
          ],
          externalReferences: [[{ resource: storedBrown, grade: 'certain', by: 'identifier' }]],
        })
      )
    )

    // Assert
    expect(summaryOf(recordsWithCandidates)).toEqual({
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

  it('should draw one id if saved as new, in plan order, for each record a server record sits under the provisional id of, and give every other record its provisional id', () => {
    // Arrange
    const records = groupPlacedResources([
      copyOf(detached(tyraWire), 'tyra'),
      KEYLESS_BINARY,
      copyOf(detached(observationWire), 'a1c-1'),
      copyOf(detached(prescriptionWire), 'rx-1'),
    ]).records
    const queries = buildCandidateQueries(records, [])
    const underDerivedId = (wire: object, id: string): CandidateAnswers.RecordAnswer =>
      CandidateAnswers.makeRecordAnswer({
        candidates: [],
        serverRecordUnderDerivedId: Option.some(stored({ ...wire, id })),
      })
    const nothingThere = CandidateAnswers.makeRecordAnswer({
      candidates: [],
      serverRecordUnderDerivedId: Option.none(),
    })

    // Act
    const recordsWithCandidates = Effect.runSync(
      attributeAnswers(
        countingMinter(),
        queries,
        CandidateAnswers.make({
          records: [
            underDerivedId(tyraWire, 't-1'),
            nothingThere,
            nothingThere,
            underDerivedId(prescriptionWire, 'rx-1'),
          ],
          externalReferences: [],
        })
      )
    )

    // Assert
    expect(recordsWithCandidates.records.map(({ idIfSavedAsNew }) => idIfSavedAsNew)).toEqual([
      'minted-1',
      ...records.slice(1, 3).map((record) => IncomingRecord.provisionalIdOf(record).id),
      'minted-2',
    ])
  })
})

describe('findCandidatesOnServer', () => {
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
      findCandidatesOnServer(buildCandidateQueries(records, external)),
      storedResources
    )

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
        records: [
          {
            candidates: [['Patient/p-1', 'certain', 'identifier']],
            serverRecordUnderDerivedId: Option.none(),
          },
          {
            candidates: [],
            serverRecordUnderDerivedId: Option.some(
              `Observation/${derivedId('Observation', 'a1c-1')}`
            ),
          },
          { candidates: [], serverRecordUnderDerivedId: Option.none() },
        ],
        externalReferences: [['Practitioner/pr-1']],
      },
    })
  })

  it('should answer each record query with its search’s candidates and, when its id is derived, its own read, and each external reference query after the records’', async () => {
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
    const { result } = await runAgainst(
      findCandidatesOnServer(buildCandidateQueries(records, [BROWN_REFERENCE])),
      storedResources
    )

    // Assert
    expect(answersSummaryOf(result)).toEqual({
      records: [
        {
          candidates: [['Patient/p-1', 'certain', 'identifier']],
          serverRecordUnderDerivedId: Option.none(),
        },
        { candidates: [], serverRecordUnderDerivedId: Option.none() },
        {
          candidates: [],
          serverRecordUnderDerivedId: Option.some(
            `Observation/${derivedId('Observation', 'a1c-1')}`
          ),
        },
      ],
      externalReferences: [['Practitioner/pr-1']],
    })
  })

  it('should read the derived id of a record found by identifier too', async () => {
    // Arrange
    const records = groupPlacedResources([copyOf(detached(tyraWire), 'tyra')]).records

    // Act
    const { requests } = await runAgainst(
      findCandidatesOnServer(buildCandidateQueries(records, [])),
      [stored({ ...tyraWire, id: 'p-1' })]
    )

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
    const { result, requests } = await runAgainst(
      findCandidatesOnServer(buildCandidateQueries(records, [])),
      []
    )

    // Assert
    expect({ requests, answers: answersSummaryOf(result) }).toEqual({
      requests: [],
      answers: {
        records: [{ candidates: [], serverRecordUnderDerivedId: Option.none() }],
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
      const { exit } = await exitAgainst(
        findCandidatesOnServer(buildCandidateQueries(records, external)),
        [],
        {
          ...ANSWERS_AT_ONCE,
          refuses: Option.some(refused),
        }
      )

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
    const { exit, requests } = await exitAgainst(
      findCandidatesOnServer(buildCandidateQueries(records, external)),
      [],
      {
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
      }
    )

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

describe('noServer', () => {
  it('should answer every record query and every external reference query with nothing found, in their order, and send nothing', async () => {
    // Arrange
    const { records, external } = sampleImport()

    // Act
    const answers = await Effect.runPromise(noServer(buildCandidateQueries(records, external)))

    // Assert
    expect(answersSummaryOf(answers)).toEqual({
      records: [
        { candidates: [], serverRecordUnderDerivedId: Option.none() },
        { candidates: [], serverRecordUnderDerivedId: Option.none() },
        { candidates: [], serverRecordUnderDerivedId: Option.none() },
      ],
      externalReferences: [[]],
    })
  })
})
