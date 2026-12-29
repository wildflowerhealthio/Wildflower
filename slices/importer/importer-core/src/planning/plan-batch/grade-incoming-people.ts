/**
 * SKETCH (#1470). Grade incoming people: the people of an import matched to
 * each other, as part of Grade (`gradeCandidatesOfImport`). A function of
 * the records and what Find gave, never of a suggestion or a choice.
 *
 * @packageDocumentation
 */
import type { EvidenceOfDifferentEntities } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { Array as Arr, Option } from 'effect'

import type { RecordKey, RecordWithCandidates, RecordWithMatches } from '../../domain/index.ts'

/**
 * The Patients or the Practitioners of an import that identifiers join, and
 * the server records those are matched to by identifier. Two are joined when
 * they share an identifier, or are both joined to a third.
 *
 * @remarks
 * Every person is in exactly one group, most of them alone. A group is made
 * from identifiers and nothing else, so no order of the files changes it.
 */
interface IdentifierGroup {
  readonly people: Arr.NonEmptyReadonlyArray<RecordKey.Type>
  readonly serverRecords: readonly FhirResourceWithId[]
  /**
   * What says the group is more than one person
   * (`EvidenceOfDifferentEntities.amongAnyTwo` of the people and the server
   * records); `None` when it is one. Names count while the people bring an
   * identifier that no server record of the group carries.
   */
  readonly evidence: Option.Option<EvidenceOfDifferentEntities.Type>
}

/** The groups of the people among `records`. */
declare const identifierGroupsOf: (
  records: readonly RecordWithCandidates.Type[]
) => readonly IdentifierGroup[]

/**
 * `records` with what the import's people say of each other:
 *
 * 1. Two of one group are incoming matches of each other, by identifier, on
 *    the group's evidence: `certain` when there is none, else `possible`.
 * 2. In a group with evidence, each person's matches on the server by
 *    identifier have that evidence too, so none stays `certain`.
 * 3. Two of different groups are incoming matches by name only, when the
 *    server matcher's name rule matches them either way round.
 *
 * @remarks
 * Runs before the records that name a patient are graded. A result is never
 * more surely one record's than its patient is, so evidence found here
 * reaches the results with no rule of their own.
 */
declare const withPeopleOfImportMatched: (
  records: readonly RecordWithMatches.Type[],
  groups: readonly IdentifierGroup[]
) => readonly RecordWithMatches.Type[]

export { identifierGroupsOf, withPeopleOfImportMatched }
export type { IdentifierGroup }
