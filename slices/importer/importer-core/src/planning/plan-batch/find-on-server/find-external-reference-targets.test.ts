import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResourceWithId,
  LogicalReference,
  literalReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { Cause, Effect, Exit, HashMap, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { LogicalReferenceMap } from '../../../domain/index.ts'
import {
  detached,
  NAMES,
  sampleTyraWire,
  SOURCE,
  stored,
} from '../../../testing/import-plan.test-helpers.ts'
import {
  ANSWERS_AT_ONCE,
  exitAgainst,
  exitAgainstWires,
  runAgainst,
} from '../../../testing/plan-import.test-helpers.ts'
import { FindExternalReferenceTargets } from '../../index.ts'
import { assignExternalReferenceTargetAnswers } from './assign-answers.ts'
import { buildExternalReferenceTargetQueries } from './build-external-reference-target-queries.ts'
import type * as ExternalReferenceTargetAnswers from './external-reference-target-answers.ts'
import { StoredRecordUnreadable } from './stored-record-unreadable.ts'

/**
 * Covers Find external reference targets: the queries built, the answers
 * assigned, and what answers them:
 * `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` against
 * an in-memory server, and `FindExternalReferenceTargets.nothingFound`.
 */

/** A `FindExternalReferenceTargets.Type`'s answers as literal references, for a whole-value assertion. */
const answersSummaryOf = (answers: ExternalReferenceTargetAnswers.Type): unknown =>
  answers.map((resources) => resources.map(literalReferenceOf))

/** External reference target candidates as keys and literal references, for a whole-value assertion. */
const exactMatchesSummaryOf = (
  exactMatches: LogicalReferenceMap.Type<readonly FhirResourceWithId[]>
): unknown =>
  HashMap.toValues(exactMatches).map(([externalReference, resourcesFoundExactlyByIdentifier]) => ({
    externalReference: LogicalReference.key(externalReference),
    resourcesFoundExactlyByIdentifier: resourcesFoundExactlyByIdentifier.map(literalReferenceOf),
  }))

/** `FindExternalReferenceTargets.findExternalReferenceTargetsOnServer` asked about `externalReferences`. */
const findOnServer = (
  externalReferences: readonly LogicalReference.Type[]
): ReturnType<typeof FindExternalReferenceTargets.findExternalReferenceTargetsOnServer> =>
  FindExternalReferenceTargets.findExternalReferenceTargetsOnServer(
    buildExternalReferenceTargetQueries(externalReferences)
  )

/** The logical reference naming the `resourceType` record of `wire` by its first identifier. */
const referenceTo = (
  resourceType: 'Patient' | 'Practitioner',
  wire: object
): LogicalReference.Type =>
  LogicalReference.make(
    resourceType,
    Option.getOrThrow(DecodedResource.firstIdentifierOf(detached(wire)))
  )

const BROWN_WIRE = {
  resourceType: 'Practitioner',
  identifier: [{ system: NAMES, value: 'Dr. Brown' }],
}
const GREEN_WIRE = {
  resourceType: 'Practitioner',
  identifier: [{ system: NAMES, value: 'Dr. Green' }],
}
const TYRA_REFERENCE = referenceTo('Patient', sampleTyraWire)
const BROWN_REFERENCE = referenceTo('Practitioner', BROWN_WIRE)
const GREEN_REFERENCE = referenceTo('Practitioner', GREEN_WIRE)

describe('buildExternalReferenceTargetQueries', () => {
  it('should search for the target of each external reference by its identifier, in their order', () => {
    // Arrange / Act
    const queries = buildExternalReferenceTargetQueries([TYRA_REFERENCE, BROWN_REFERENCE])

    // Assert
    expect(queries).toEqual([
      {
        externalReference: TYRA_REFERENCE,
        search: MatchQuery.fromLogicalReference(TYRA_REFERENCE),
      },
      {
        externalReference: BROWN_REFERENCE,
        search: MatchQuery.fromLogicalReference(BROWN_REFERENCE),
      },
    ])
  })
})

describe('assignExternalReferenceTargetAnswers', () => {
  it('should assign each external reference the answer at its query’s position', () => {
    // Arrange
    const queries = buildExternalReferenceTargetQueries([TYRA_REFERENCE, BROWN_REFERENCE])
    const storedBrown = stored({ ...BROWN_WIRE, id: 'pr-1' })

    // Act
    const exactMatches = Effect.runSync(
      assignExternalReferenceTargetAnswers(queries, [[], [storedBrown]])
    )

    // Assert
    expect(exactMatchesSummaryOf(exactMatches)).toEqual([
      {
        externalReference: LogicalReference.key(TYRA_REFERENCE),
        resourcesFoundExactlyByIdentifier: [],
      },
      {
        externalReference: LogicalReference.key(BROWN_REFERENCE),
        resourcesFoundExactlyByIdentifier: ['Practitioner/pr-1'],
      },
    ])
  })
})

describe('FindExternalReferenceTargets.findExternalReferenceTargetsOnServer', () => {
  it('should search each type once for the targets of all its external references, and read nothing', async () => {
    // Arrange
    const storedResources = [
      stored({ ...sampleTyraWire, id: 'p-1' }),
      stored({ ...BROWN_WIRE, id: 'pr-1' }),
      stored({ ...BROWN_WIRE, id: 'pr-2' }),
      stored({ ...GREEN_WIRE, id: 'pr-3' }),
    ]

    // Act
    const { result, requests } = await runAgainst(
      findOnServer([BROWN_REFERENCE, TYRA_REFERENCE, GREEN_REFERENCE]),
      storedResources
    )

    // Assert
    expect({ requests: [...requests].toSorted(), answers: answersSummaryOf(result) }).toEqual({
      requests: [`Patient ${SOURCE}|tyra`, `Practitioner ${NAMES}|Dr. Brown,${NAMES}|Dr. Green`],
      answers: [['Practitioner/pr-1', 'Practitioner/pr-2'], ['Patient/p-1'], ['Practitioner/pr-3']],
    })
  })

  it('should answer an external reference whose target the server does not hold with nothing', async () => {
    // Arrange / Act
    const { result } = await runAgainst(findOnServer([BROWN_REFERENCE]), [])

    // Assert
    expect(answersSummaryOf(result)).toEqual([[]])
  })

  it('should send nothing when there is no external reference', async () => {
    // Arrange / Act
    const { result, requests } = await runAgainst(findOnServer([]), [])

    // Assert
    expect({ requests, answers: answersSummaryOf(result) }).toEqual({ requests: [], answers: [] })
  })

  it('should fail with ResponseError when the server refuses a search, rather than find nothing', async () => {
    // Arrange / Act
    const { exit } = await exitAgainst(findOnServer([TYRA_REFERENCE]), [], {
      ...ANSWERS_AT_ONCE,
      refuses: Option.some({ kind: 'search', status: 500 }),
    })

    // Assert
    expect(
      Exit.match(exit, {
        onSuccess: () => Option.none(),
        onFailure: (cause) => Option.map(Cause.failureOption(cause), ({ _tag }) => _tag),
      })
    ).toEqual(Option.some('ResponseError'))
  })

  it('should fail naming a stored target the client cannot read, rather than find nothing', async () => {
    // Arrange — Dr. Brown stored with a gender FHIR does not have
    const unreadableBrown = { ...BROWN_WIRE, id: 'pr-1', gender: 'banana' }

    // Act
    const { exit } = await exitAgainstWires(
      findOnServer([BROWN_REFERENCE]),
      [unreadableBrown],
      ANSWERS_AT_ONCE
    )

    // Assert
    expect(
      Exit.match(exit, {
        onSuccess: () => Option.none(),
        onFailure: Cause.failureOption,
      })
    ).toEqual(Option.some(new StoredRecordUnreadable({ storedLiteral: 'Practitioner/pr-1' })))
  })
})

describe('FindExternalReferenceTargets.nothingFound', () => {
  it('should answer every external reference query with nothing found, in their order', async () => {
    // Arrange
    const queries = buildExternalReferenceTargetQueries([TYRA_REFERENCE, BROWN_REFERENCE])

    // Act
    const answers = await Effect.runPromise(FindExternalReferenceTargets.nothingFound(queries))

    // Assert
    expect(answersSummaryOf(answers)).toEqual([[], []])
  })
})
