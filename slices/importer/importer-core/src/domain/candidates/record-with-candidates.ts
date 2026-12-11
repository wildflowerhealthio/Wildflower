/**
 * A record with candidates: an incoming record beside what the server holds of it,
 * and the id its record is written under if it is saved as new. Find candidates
 * decides that id.
 *
 * @packageDocumentation
 */
import { MatchGrade, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import * as IncomingRecord from '../records/incoming-record.ts'

/**
 * One incoming record, what the server holds of it, and the id its record
 * is written under if it is saved as new.
 *
 * @remarks
 * `candidates` are the server records `ResourceMatch.findCandidates` found
 * for it, in its order, best grade first. `serverRecordUnderDerivedId` is
 * read for every record whose provisional id is derived
 * (`PlacedResource.ProvisionalId`), whatever was found for it by identifier;
 * `None` when its id is minted or the server holds nothing there.
 * `idIfSavedAsNew` follows from it ({@link make}).
 */
interface Type {
  readonly record: IncomingRecord.Type
  readonly candidates: readonly ResourceMatch.Candidate[]
  readonly serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly idIfSavedAsNew: string
}

/**
 * `record` beside what was found for it: its `candidates`, the server record under its derived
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
  { record, candidates, serverRecordUnderDerivedId }: Omit<Type, 'idIfSavedAsNew'>
): Type => ({
  record,
  candidates,
  serverRecordUnderDerivedId,
  idIfSavedAsNew: Option.match(serverRecordUnderDerivedId, {
    onNone: () => IncomingRecord.provisionalIdOf(record).id,
    onSome: () => mintId(),
  }),
})

/**
 * `record` with nothing found: no candidate, and nothing under its derived
 * id. Nothing sits under its provisional id, so that is its id if saved as
 * new ({@link make}'s rule), and no id is drawn.
 */
const nothingFound = (record: IncomingRecord.Type): Type => ({
  record,
  candidates: [],
  serverRecordUnderDerivedId: Option.none(),
  idIfSavedAsNew: IncomingRecord.provisionalIdOf(record).id,
})

/** The server records among `candidates` found by identifier: each carries an identifier of the record. */
const resourceFoundByIdentifier = (
  candidates: readonly ResourceMatch.Candidate[]
): readonly FhirResourceWithId[] =>
  candidates.filter(({ by }) => by === 'identifier').map(({ resource }) => resource)

/**
 * The server records that are the record, its server copies: the candidates
 * found by identifier and the one under its derived id, each once by literal
 * reference.
 */
const candidateServerResources = (recordWithCandidates: Type): readonly FhirResourceWithId[] =>
  dedupeInOrderBy(
    [
      ...resourceFoundByIdentifier(recordWithCandidates.candidates),
      ...Option.toArray(recordWithCandidates.serverRecordUnderDerivedId),
    ],
    literalReferenceOf
  )

/**
 * The look-alikes a suggestion counts: the server records found by name
 * graded so they may not need more review
 * (`MatchGrade.mayNotNeedAdditionalReview`), best grade first. A `possible`
 * match is not one.
 */
const probableLookAlikesOf = (recordWithCandidates: Type): readonly FhirResourceWithId[] =>
  recordWithCandidates.candidates
    .filter(({ by, grade }) => by === 'name' && MatchGrade.mayNotNeedAdditionalReview(grade))
    .map(({ resource }) => resource)

export {
  resourceFoundByIdentifier,
  make,
  probableLookAlikesOf,
  candidateServerResources,
  nothingFound,
}
export type { Type }
