/**
 * A differences memo: the comparable references of an import's records,
 * beside the differences found under them, so the same two resources give
 * back the same differences without comparing them again.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'

import type * as MatchedRecord from '../../5-match/matched-record.ts'
import type * as Difference from '../difference.ts'
import * as ComparableReferences from './comparable-references.ts'
import * as DifferencesOf from './differences-of.ts'

/**
 * The comparable references of an import's records, and the differences
 * found under them by the incoming resource and the existing resource
 * compared, each by identity.
 *
 * @remarks
 * The one mutable value a plan holds: {@link differencesOf} fills
 * `differencesFound` as it reads it. That is sound because a key's
 * resources are never changed once made, and the same two resources under
 * the same comparable references always give the same differences, so a
 * value found once stays right. The two parts are made together
 * ({@link of}): differences found under other comparable references would
 * be wrong answers.
 */
interface Type {
  readonly comparableReferences: ComparableReferences.Type
  readonly differencesFound: WeakTupleMap.Type<
    readonly [incoming: FhirResource, existing: FhirResource],
    readonly Difference.Type[]
  >
}

/** The memo of `matchedRecords`: their comparable references (`ComparableReferences.of`), no differences found yet. */
const of = (matchedRecords: readonly MatchedRecord.Type[]): Type => ({
  comparableReferences: ComparableReferences.of(matchedRecords),
  differencesFound: WeakTupleMap.make(),
})

/**
 * The differences of `incoming` from `existing`, their references compared
 * by `memo`'s comparable references (`differencesOf`): the ones `memo`
 * holds for the two, else found and held there.
 */
const differencesOf = (
  memo: Type,
  incoming: FhirResource,
  existing: FhirResource
): readonly Difference.Type[] =>
  WeakTupleMap.getOrInsertComputed(memo.differencesFound, [incoming, existing], () =>
    DifferencesOf.differencesOf(incoming, existing, memo.comparableReferences)
  )

export { differencesOf, of }
export type { Type }
