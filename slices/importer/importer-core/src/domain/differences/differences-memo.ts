/**
 * A differences memo: what an import's records are compared under, beside
 * the differences found under it. The same two resources give back the same
 * differences without being compared again.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  patientFieldOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import * as ExistingRecord from '../candidates/existing-record.ts'
import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import * as Difference from './difference.ts'
import * as DifferencesOf from './differences-of.ts'
import * as EquivalentLiteralReferences from './equivalent-literal-references.ts'

/** The key the differences of two resources are held under: the incoming resource, then the existing one. */
type ComparedResources = readonly [incoming: FhirResource, existing: FhirResource]

/** The differences found of each two resources compared. */
type DifferencesFound = WeakTupleMap.Type<ComparedResources, readonly Difference.Type[]>

/**
 * Under each record's incoming resource, by identity, the literal of each
 * server record matched to it that may be another patient's
 * (`ExistingRecord.mayBeOfDifferentPatient`), so that a merge into it never
 * changes whose record it is unsaid. An edit is
 * another resource, so it is under no key: it names whom the reviewer had
 * it name.
 */
type RecordsThatMayBeOfAnotherPatient = ReadonlyMap<FhirResource, ReadonlySet<string>>

/**
 * What an import's records are compared under (their equivalent literal
 * references, and which of their matches may be another patient's records),
 * and `differencesFound` under it, by the two resources compared, each by
 * identity.
 *
 * @remarks
 * The one mutable value a plan holds: {@link differencesOf} fills
 * `differencesFound` as it reads it. That is sound: a key's resources never
 * change, and the same two under the same facts give the same differences.
 * So the parts are made together ({@link make}).
 */
interface Type {
  readonly equivalentLiteralReferences: EquivalentLiteralReferences.Type
  readonly recordsThatMayBeOfAnotherPatient: RecordsThatMayBeOfAnotherPatient
  readonly differencesFound: DifferencesFound
}

/** The {@link RecordsThatMayBeOfAnotherPatient} of `recordsWithMatches`. */
const recordsThatMayBeOfAnotherPatientAmong = (
  recordsWithMatches: readonly RecordWithMatches.Type[]
): RecordsThatMayBeOfAnotherPatient =>
  new Map(
    recordsWithMatches.flatMap((recordWithMatches) => {
      const literals = recordWithMatches.matches
        .filter(({ basis }) =>
          ExistingRecord.mayBeOfDifferentPatient(ExistingRecord.Matched({ basis }))
        )
        .map(({ resource }) => literalReferenceOf(resource))
      return literals.length === 0
        ? []
        : [[IncomingResource.resourceOf(recordWithMatches), new Set(literals)] as const]
    })
  )

/**
 * The memo of `recordsWithMatches`: their equivalent literal references
 * (`EquivalentLiteralReferences.make`) and which of their matches
 * may be another patient's records, no differences found yet.
 */
const make = (recordsWithMatches: readonly RecordWithMatches.Type[]): Type => ({
  equivalentLiteralReferences: EquivalentLiteralReferences.make(recordsWithMatches),
  recordsThatMayBeOfAnotherPatient: recordsThatMayBeOfAnotherPatientAmong(recordsWithMatches),
  differencesFound: WeakTupleMap.make(),
})

/**
 * `differences` with the field `incoming` names its patient in always among
 * them, last, as one that overwrites.
 */
const withPatientAmong = (
  differences: readonly Difference.Type[],
  incoming: FhirResource
): readonly Difference.Type[] => {
  const patientField = patientFieldOf(incoming)
  return [
    ...differences.filter(({ field }) => !Option.contains(patientField, field)),
    ...Option.toArray(Option.map(patientField, (field) => Difference.Overwrites({ field }))),
  ]
}

/**
 * The differences of `incoming` from `existing`, their references compared
 * by `memo`'s equivalent literal references (`differencesOf`). They are the ones
 * `memo` holds for the two. When it holds none, they are found and held
 * there.
 *
 * @remarks
 * From a record `memo` holds as maybe another patient's than `incoming`
 * ({@link RecordsThatMayBeOfAnotherPatient}), known by its literal, the patient is
 * always among them ({@link withPatientAmong}): two people can share the
 * number each is named by, so the two references can read alike.
 */
const differencesOf = (
  memo: Type,
  incoming: FhirResource,
  existing: FhirResourceWithId
): readonly Difference.Type[] =>
  WeakTupleMap.getOrInsertComputed(memo.differencesFound, [incoming, existing], () => {
    const differences = DifferencesOf.differencesOf(
      incoming,
      existing,
      memo.equivalentLiteralReferences
    )
    const mayBeRecordOfAnotherPatient =
      memo.recordsThatMayBeOfAnotherPatient.get(incoming)?.has(literalReferenceOf(existing)) ??
      false
    return mayBeRecordOfAnotherPatient ? withPatientAmong(differences, incoming) : differences
  })

export { differencesOf, make }
export type { Type }
