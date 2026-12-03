import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Cause, Effect, Exit, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as MatchedRecord from '../../../domain/matches/matched-record.ts'
import * as IncomingRecord from '../../../domain/records/incoming-record.ts'
import {
  copyOf,
  detached,
  observationWire,
  prescriptionWire,
  tyraWire,
} from '../../../testing/plan-import.test-helpers.ts'
import { groupPlacedResources } from '../group-placed-resources.ts'
import * as MatchedRecords from './matched-records.ts'
import { type Matcher, noServer } from './matcher.ts'
import { thatThrowsIfAnswersDifferFromInput } from './that-throws-if-answers-differ-from-input.ts'

/**
 * Covers a matcher that throws if its answers differ from its input: an
 * answer for what was asked passes through, and an answer about other
 * records or external references is a defect naming the first that differs.
 */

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

/** `noServer` with its answer changed by `change`: a matcher with a mistake in it. */
const mistaken =
  (change: (matched: MatchedRecords.Type) => MatchedRecords.Type): Matcher<never, never> =>
  (records, externalReferences) =>
    Effect.map(noServer(records, externalReferences), change)

/** The message `exit` died with, or how else it ended. */
const defectMessageOf = <A, E>(exit: Exit.Exit<A, E>): string =>
  Exit.match(exit, {
    onSuccess: () => 'matched',
    onFailure: (cause) =>
      Option.match(Cause.dieOption(cause), {
        onNone: () => 'another ending',
        onSome: (defect) => (defect instanceof Error ? defect.message : 'not an Error'),
      }),
  })

describe('thatThrowsIfAnswersDifferFromInput', () => {
  it('should give what its matcher gives when it answers for what was asked, in order', async () => {
    // Arrange
    const { records, external } = sampleImport()

    // Act
    const given = await Effect.runPromise(
      thatThrowsIfAnswersDifferFromInput(noServer)(records, external)
    )

    // Assert
    expect(given).toEqual(await Effect.runPromise(noServer(records, external)))
  })

  it.each<{
    readonly what: string
    readonly given: (records: readonly MatchedRecord.Type[]) => readonly MatchedRecord.Type[]
    readonly at: (titles: readonly string[]) => string
  }>([
    {
      what: 'drops its first record',
      given: (records) => records.slice(1),
      at: ([first, second]) => `at 0, ${first} was asked and ${second} given`,
    },
    {
      what: 'swaps its first two records',
      given: ([first, second, ...rest]) =>
        [second, first, ...rest].filter((record) => record !== undefined),
      at: ([first, second]) => `at 0, ${first} was asked and ${second} given`,
    },
    {
      what: 'drops its last record',
      given: (records) => records.slice(0, -1),
      at: (titles) => `at ${titles.length - 1}, ${titles.at(-1)} was asked and nothing given`,
    },
  ])(
    'should die, naming the first record that differs, with a matcher that $what',
    async ({ given, at }) => {
      // Arrange
      const { records, external } = sampleImport()
      const outOfStep = mistaken((matched) =>
        MatchedRecords.make({ ...matched, records: given(matched.records) })
      )

      // Act
      const exit = await Effect.runPromiseExit(
        thatThrowsIfAnswersDifferFromInput(outOfStep)(records, external)
      )

      // Assert
      expect(defectMessageOf(exit)).toEqual(
        `The matcher's records are not the ones asked: ${at(records.map(IncomingRecord.titleOf))}`
      )
    }
  )

  it('should die, naming the first external reference that differs, with a matcher that drops one', async () => {
    // Arrange
    const { records, external } = sampleImport()
    const withoutReferences = mistaken((matched) =>
      MatchedRecords.make({ ...matched, externalReferences: [] })
    )

    // Act
    const exit = await Effect.runPromiseExit(
      thatThrowsIfAnswersDifferFromInput(withoutReferences)(records, external)
    )

    // Assert
    expect(defectMessageOf(exit)).toEqual(
      `The matcher's external references are not the ones asked: at 0, ${external.map(LogicalReference.key).join(', ')} was asked and nothing given`
    )
  })
})
