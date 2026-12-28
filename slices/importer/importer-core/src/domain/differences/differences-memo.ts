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
 * Under each record's incoming resource (`IncomingResource.resourceOf`), by
 * identity, the literal of each server record matched to it that the
 * matcher has evidence is another patient's
 * (`ExistingRecord.hasEvidenceOfDifferentPatients`). A resource with no
 * such match is absent.
 *
 * @remarks
 * An edit of a record is another resource than its incoming one, so it is
 * under no key here: an edit names whom the reviewer had it name.
 */
type RecordsOfAnotherPatient = ReadonlyMap<FhirResource, ReadonlySet<string>>

/**
 * What an import's records are compared under, and the differences found
 * under it: the equivalent literal references of its records, which of
 * their matches are another patient's records, and `differencesFound`,
 * held by the incoming resource and the existing resource compared, each by
 * identity.
 *
 * @remarks
 * The one mutable value a plan holds: {@link differencesOf} fills
 * `differencesFound` as it reads it. That is sound for two reasons. A key's
 * resources are never changed once made. And the same two resources
 * compared under the same two facts always give the same differences. So a
 * value found once stays right. The parts are made together
 * ({@link make}), since differences found under other facts would be wrong
 * answers.
 */
interface Type {
  readonly equivalentLiteralReferences: EquivalentLiteralReferences.Type
  readonly recordsOfAnotherPatient: RecordsOfAnotherPatient
  readonly differencesFound: DifferencesFound
}

/** The {@link RecordsOfAnotherPatient} of `recordsWithMatches`. */
const recordsOfAnotherPatientAmong = (
  recordsWithMatches: readonly RecordWithMatches.Type[]
): RecordsOfAnotherPatient =>
  new Map(
    recordsWithMatches.flatMap((recordWithMatches) => {
      const literals = recordWithMatches.matches
        .filter(({ basis }) =>
          ExistingRecord.hasEvidenceOfDifferentPatients(ExistingRecord.Matched({ basis }))
        )
        .map(({ resource }) => literalReferenceOf(resource))
      return literals.length === 0
        ? []
        : [[IncomingResource.resourceOf(recordWithMatches), new Set(literals)] as const]
    })
  )

/**
 * The memo of `recordsWithMatches`: their equivalent literal references
 * (`EquivalentLiteralReferences.make`) and which of their matches are
 * another patient's records, no differences found yet.
 */
const make = (recordsWithMatches: readonly RecordWithMatches.Type[]): Type => ({
  equivalentLiteralReferences: EquivalentLiteralReferences.make(recordsWithMatches),
  recordsOfAnotherPatient: recordsOfAnotherPatientAmong(recordsWithMatches),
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
 * When `existing` is a record `memo` holds as another patient's than
 * `incoming` ({@link RecordsOfAnotherPatient}), the patient is always among
 * them ({@link withPatientAmong}): two people can share the number each is
 * named by, so the two references can read alike. `existing` is known by
 * its literal, so it is the same record with what has accumulated into it
 * applied.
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
    const isRecordOfAnotherPatient =
      memo.recordsOfAnotherPatient.get(incoming)?.has(literalReferenceOf(existing)) ?? false
    return isRecordOfAnotherPatient ? withPatientAmong(differences, incoming) : differences
  })

export { differencesOf, make }
export type { Type }
