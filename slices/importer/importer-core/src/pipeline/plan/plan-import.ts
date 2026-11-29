/**
 * Building the import plan: an import's copies matched as the caller names
 * and suggested from what the server holds.
 *
 * @packageDocumentation
 */
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Equal, Option } from 'effect'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import * as IncomingRecord from '../4-group/incoming-record.ts'
import type * as MatchedRecords from '../5-match/matched-records.ts'
import type { Matcher } from '../5-match/matcher.ts'
import { suggestPlan } from '../6-suggest/suggest-plan.ts'
import type * as ImportPlan from './import-plan.ts'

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
  const textAt = (values: readonly A[], position: number): string =>
    Option.match(Arr.get(values, position), { onNone: () => 'nothing', onSome: textOf })
  return Option.map(
    Arr.findFirst(
      Arr.range(0, Math.max(asked.length, given.length) - 1),
      (position) =>
        !Option.getEquivalence(Equal.equals)(
          Option.map(Arr.get(asked, position), keyOf),
          Option.map(Arr.get(given, position), keyOf)
        )
    ),
    (position) =>
      `at ${position}, ${textAt(asked, position)} was asked and ${textAt(given, position)} given`
  )
}

/**
 * What is wrong with `matchedRecords` as the matcher's answer about
 * `records` and `externalReferences`: the first matched record that is not
 * the record asked at its position (by key), else the first matched external
 * reference that is not the reference asked at its position; `None` when
 * each is the one asked, in order.
 */
const mismatchOf = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[],
  matchedRecords: MatchedRecords.Type
): Option.Option<string> =>
  Option.orElse(
    Option.map(
      firstDifference(
        records,
        matchedRecords.records.map(({ record }) => record),
        ({ key }) => key,
        IncomingRecord.titleOf
      ),
      (difference) => `The matcher's records are not the ones asked: ${difference}`
    ),
    () =>
      Option.map(
        firstDifference(
          externalReferences,
          matchedRecords.externalReferences.map(({ externalReference }) => externalReference),
          LogicalReference.key,
          LogicalReference.key
        ),
        (difference) => `The matcher's external references are not the ones asked: ${difference}`
      )
  )

/**
 * The import plan of `copies`: their records (`groupPlacedResources`)
 * matched by `matcher` and suggested from what it finds
 * ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param matcher - `matchAgainstServer` to match against the FHIR
 *   server, or `noServer` for an import with no server
 * @returns The plan; fails with whatever `matcher` fails with, and dies,
 *   naming the first that differs, when the matcher's records or external
 *   references are not the ones it was asked about, in order: a plan is of
 *   the records it was asked to plan
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  matcher: Matcher<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  return Effect.flatMap(matcher(records, recordReferences.external), (matchedRecords) =>
    Option.match(mismatchOf(records, recordReferences.external, matchedRecords), {
      onNone: () => Effect.succeed(suggestPlan(matchedRecords, recordReferences)),
      onSome: Effect.dieMessage,
    })
  )
}

export { planImport }
