/**
 * A differences memo: the equivalent literal references of an import's records,
 * beside the differences found under them. The same two resources give back
 * the same differences without being compared again.
 *
 * @packageDocumentation
 */
import { type FhirResource, patientFieldOf } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as Difference from './difference.ts'
import * as DifferencesOf from './differences-of.ts'
import * as EquivalentLiteralReferences from './equivalent-literal-references.ts'

/** The key the differences of two resources are held under: the incoming resource, then the existing one. */
type ComparedResources = readonly [incoming: FhirResource, existing: FhirResource]

/** The differences found of each two resources compared. */
type DifferencesFound = WeakTupleMap.Type<ComparedResources, readonly Difference.Type[]>

/**
 * The equivalent literal references of an import's records, and the differences
 * found under them. `differencesFound` holds them by the incoming resource
 * and the existing resource compared, each by identity, and
 * `differencesFoundFromAnotherPatient` those of
 * {@link differencesFromAnotherPatient}, in the same way.
 *
 * @remarks
 * The one mutable value a plan holds: {@link differencesOf} fills
 * `differencesFound` as it reads it, and so does its sibling. That is sound for two reasons. A key's
 * resources are never changed once made. And the same two resources under
 * the same equivalent literal references always give the same differences. So a
 * value found once stays right. The two parts are made together
 * ({@link make}), since differences found under other equivalent literal references
 * would be wrong answers.
 */
interface Type {
  readonly equivalentLiteralReferences: EquivalentLiteralReferences.Type
  readonly differencesFound: DifferencesFound
  readonly differencesFoundFromAnotherPatient: DifferencesFound
}

/** The memo of `recordsWithMatches`: their equivalent literal references (`EquivalentLiteralReferences.make`), no differences found yet. */
const make = (recordsWithMatches: readonly RecordWithMatches.Type[]): Type => ({
  equivalentLiteralReferences: EquivalentLiteralReferences.make(recordsWithMatches),
  differencesFound: WeakTupleMap.make(),
  differencesFoundFromAnotherPatient: WeakTupleMap.make(),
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

/**
 * The differences of `incoming` from `existing`, a record filed under
 * another patient than it: {@link differencesOf}, the field both name their
 * patient in always among them, last. Two people can share the number each
 * is named by, so the two references can read alike.
 */
const differencesFromAnotherPatient = (
  memo: Type,
  incoming: FhirResource,
  existing: FhirResource
): readonly Difference.Type[] =>
  WeakTupleMap.getOrInsertComputed(
    memo.differencesFoundFromAnotherPatient,
    [incoming, existing],
    () => {
      const patientField = patientFieldOf(incoming)
      return [
        ...differencesOf(memo, incoming, existing).filter(
          ({ field }) => !Option.contains(patientField, field)
        ),
        ...Option.toArray(Option.map(patientField, (field) => Difference.Overwrites({ field }))),
      ]
    }
  )

export { differencesFromAnotherPatient, differencesOf, make }
export type { Type }
