/**
 * A record with candidates: an incoming record beside what the server holds of it,
 * and the id its record is written under if it is saved as new. Find candidates
 * decides that id.
 *
 * @packageDocumentation
 */
import { MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import * as IncomingRecord from '../records/incoming-record.ts'

/**
 * One incoming record, what the server holds of it, and the id its record
 * is written under if it is saved as new.
 *
 * @remarks
 * `searchResult` is what `ResourceMatch.findCandidates` found for it:
 * exact matches by identifier, fuzzy matches by name, or nothing.
 * `serverRecordUnderDerivedId` is read for every record whose provisional id
 * is derived (`PlacedResource.ProvisionalId`), whatever was found for it by
 * identifier; `None` when its id is minted or the server holds nothing there.
 * `idIfSavedAsNew` follows from it ({@link make}).
 */
interface Type {
  readonly record: IncomingRecord.Type
  readonly searchResult: ResourceMatch.SearchResult
  readonly serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly idIfSavedAsNew: string
}

/**
 * `record` beside what was found for it: its `searchResult`, the server record under its derived
 * id, and its id if saved as new.
 *
 * @param mintId - Draws one id each time it is called; `randomResourceId`
 *   outside tests
 *
 * @remarks
 * The id if saved as new is the record's provisional id
 * (`IncomingRecord.provisionalIdOf`). When a server record sits under that
 * id (`serverRecordUnderDerivedId`), it is an id drawn from `mintId`
 * instead. `mintId` is called once in that case, and not otherwise.
 */
const make = (
  mintId: () => string,
  { record, searchResult, serverRecordUnderDerivedId }: Omit<Type, 'idIfSavedAsNew'>
): Type => ({
  record,
  searchResult,
  serverRecordUnderDerivedId,
  idIfSavedAsNew: Option.match(serverRecordUnderDerivedId, {
    onNone: () => IncomingRecord.provisionalIdOf(record).id,
    onSome: () => mintId(),
  }),
})

/**
 * `record` with nothing found: nothing by search, and nothing under its derived
 * id. Nothing sits under its provisional id, so that is its id if saved as
 * new ({@link make}'s rule), and no id is drawn.
 */
const nothingFound = (record: IncomingRecord.Type): Type => ({
  record,
  searchResult: ResourceMatch.NothingFound(),
  serverRecordUnderDerivedId: Option.none(),
  idIfSavedAsNew: IncomingRecord.provisionalIdOf(record).id,
})

/** The server resources the record's search found exactly, by identifier: each carries an identifier of the record. */
const resourcesFoundExactlyByIdentifier = (
  recordWithCandidates: Type
): readonly FhirResourceWithId[] =>
  ResourceMatch.resourcesFoundExactlyByIdentifierOf(recordWithCandidates.searchResult)

/**
 * The server records that are the record, its server copies: the resources
 * found exactly by identifier and the one under its derived id, each once by
 * literal reference.
 */
const candidateServerResources = (recordWithCandidates: Type): readonly FhirResourceWithId[] =>
  dedupeInOrderBy(
    [
      ...resourcesFoundExactlyByIdentifier(recordWithCandidates),
      ...Option.toArray(recordWithCandidates.serverRecordUnderDerivedId),
    ],
    literalReferenceOf
  )

/**
 * The fuzzy matches a suggestion counts: those graded so they may not need
 * more review (`MatchGrade.mayNotNeedAdditionalReview`), best grade first. A
 * `possible` match is not one.
 */
const probableFuzzyMatchesOf = (recordWithCandidates: Type): readonly FhirResourceWithId[] =>
  ResourceMatch.fuzzyMatchesOf(recordWithCandidates.searchResult)
    .filter(({ grade }) => MatchGrade.mayNotNeedAdditionalReview(grade))
    .map(({ resource }) => resource)

export {
  resourcesFoundExactlyByIdentifier,
  make,
  probableFuzzyMatchesOf,
  candidateServerResources,
  nothingFound,
}
export type { Type }
