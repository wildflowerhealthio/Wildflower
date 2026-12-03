/**
 * A matcher that throws if its answers differ from its input: any matcher
 * wrapped so that an answer about other records or external references
 * than the ones asked is a defect.
 *
 * @packageDocumentation
 */
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Equal, Option, pipe } from 'effect'

import * as IncomingRecord from '../../../domain/records/incoming-record.ts'
import type * as MatchedRecords from './matched-records.ts'
import type { Matcher } from './matcher.ts'

/** Whether two keys, each `None` past the end of its list, are the same. */
const isSameKey = Option.getEquivalence(Equal.equals)

/**
 * Where `given` first differs from `asked`, compared by `keyOf`: what was
 * asked there and what was given, each by `textOf`, `nothing` past either
 * end; `None` when they are the same, in the same order.
 */
const firstDifference = <A>(
  asked: readonly A[],
  given: readonly A[],
  keyOf: (value: A) => unknown,
  textOf: (value: A) => string
): Option.Option<string> => {
  const keyAt = (values: readonly A[], position: number): Option.Option<unknown> =>
    Option.map(Arr.get(values, position), keyOf)
  const textAt = (values: readonly A[], position: number): string =>
    Option.match(Arr.get(values, position), { onNone: () => 'nothing', onSome: textOf })
  return pipe(
    Arr.range(0, Math.max(asked.length, given.length) - 1),
    Arr.findFirst((position) => !isSameKey(keyAt(asked, position), keyAt(given, position))),
    Option.map(
      (position) =>
        `at ${position}, ${textAt(asked, position)} was asked and ${textAt(given, position)} given`
    )
  )
}

/**
 * What is wrong with `matchedRecords` as a matcher's answer about `records`
 * and `externalReferences`: the first matched record that is not the record
 * asked at its position (by key), else the first matched external reference
 * that is not the reference asked at its position; `None` when each is the
 * one asked, in order.
 */
const mismatchOf = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[],
  matchedRecords: MatchedRecords.Type
): Option.Option<string> =>
  pipe(
    firstDifference(
      records,
      matchedRecords.records.map(({ record }) => record),
      ({ key }) => key,
      IncomingRecord.titleOf
    ),
    Option.map((difference) => `The matcher's records are not the ones asked: ${difference}`),
    Option.orElse(() =>
      pipe(
        firstDifference(
          externalReferences,
          matchedRecords.externalReferences.map(({ externalReference }) => externalReference),
          LogicalReference.key,
          LogicalReference.key
        ),
        Option.map(
          (difference) => `The matcher's external references are not the ones asked: ${difference}`
        )
      )
    )
  )

/**
 * A matcher that gives what `matcher` gives, and throws (dies, as an
 * Effect), naming the first that differs, when the matched records or
 * matched external references are not the ones it was asked about, in
 * order.
 *
 * @remarks
 * A matcher is a function anyone can write, and it hands the records back
 * inside its answer. Only a matcher with a mistake in it answers about
 * other records, so the mistake is a defect, not a failure a caller
 * handles. `matchAgainstServer` and `noServer` always answer as asked.
 */
const thatThrowsIfAnswersDifferFromInput =
  <E, R>(matcher: Matcher<E, R>): Matcher<E, R> =>
  (records, externalReferences) =>
    matcher(records, externalReferences).pipe(
      Effect.tap((matchedRecords) =>
        Option.match(mismatchOf(records, externalReferences, matchedRecords), {
          onNone: () => Effect.void,
          onSome: Effect.dieMessage,
        })
      )
    )

export { thatThrowsIfAnswersDifferFromInput }
