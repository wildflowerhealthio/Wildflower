/**
 * A differences memo: the equivalent literal references of an import's records,
 * beside the differences found under them. The same two resources give back
 * the same differences without being compared again.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'

import type * as RecordWithCandidates from '../candidates/record-with-candidates.ts'
import type * as Difference from './difference.ts'
import * as DifferencesOf from './differences-of.ts'
import * as EquivalentLiteralReferences from './equivalent-literal-references.ts'

/** The key the differences of two resources are held under: the incoming resource, then the existing one. */
type ComparedResources = readonly [incoming: FhirResource, existing: FhirResource]

/**
 * The equivalent literal references of an import's records, and the differences
 * found under them. `differencesFound` holds them by the incoming resource
 * and the existing resource compared, each by identity.
 *
 * @remarks
 * The one mutable value a plan holds: {@link differencesOf} fills
 * `differencesFound` as it reads it. That is sound for two reasons. A key's
 * resources are never changed once made. And the same two resources under
 * the same equivalent literal references always give the same differences. So a
 * value found once stays right. The two parts are made together
 * ({@link make}), since differences found under other equivalent literal references
 * would be wrong answers.
 */
interface Type {
  readonly equivalentLiteralReferences: EquivalentLiteralReferences.Type
  readonly differencesFound: WeakTupleMap.Type<ComparedResources, readonly Difference.Type[]>
}

/** The memo of `recordsWithCandidates`: their equivalent literal references (`EquivalentLiteralReferences.make`), no differences found yet. */
const make = (recordsWithCandidates: readonly RecordWithCandidates.Type[]): Type => ({
  equivalentLiteralReferences: EquivalentLiteralReferences.make(recordsWithCandidates),
  differencesFound: WeakTupleMap.make(),
})

/**
 * The differences of `incoming` from `existing`, their references compared
 * by `memo`'s equivalent literal references (`differencesOf`). They are the ones
 * `memo` holds for the two. When it holds none, they are found and held
 * there.
 */
const differencesOf = (
  memo: Type,
  incoming: FhirResource,
  existing: FhirResource
): readonly Difference.Type[] =>
  WeakTupleMap.getOrInsertComputed(memo.differencesFound, [incoming, existing], () =>
    DifferencesOf.differencesOf(incoming, existing, memo.equivalentLiteralReferences)
  )

export { differencesOf, make }
export type { Type }
