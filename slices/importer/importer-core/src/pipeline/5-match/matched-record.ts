/**
 * A matched record: an incoming record beside what the server holds of it,
 * as Match leaves it. Before Suggest, each is given the id its record is
 * written under if it is saved as new.
 *
 * @packageDocumentation
 */
import { MatchGrade, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'

/**
 * One incoming record and what the server holds of it.
 *
 * @remarks
 * `candidates` are the server records `ResourceMatch.findCandidates` found
 * for it, in its order, best grade first. `serverRecordUnderDerivedId` is
 * read for every record whose provisional id is derived
 * (`PlacedResource.ProvisionalId`), whatever was found for it by identifier;
 * `None` when its id is minted or the server holds nothing there.
 */
interface Type {
  readonly record: IncomingRecord.Type
  readonly candidates: readonly ResourceMatch.Candidate[]
  readonly serverRecordUnderDerivedId: Option.Option<FhirResourceWithId>
}

/**
 * A matched record and the id its record is written under if it is saved as
 * new ({@link withIdIfSavedAsNew}).
 */
interface WithIdIfSavedAsNew extends Type {
  readonly idIfSavedAsNew: string
}

/** `record` matched: its `candidates` and the server record under its derived id. */
const make = ({ record, candidates, serverRecordUnderDerivedId }: Type): Type => ({
  record,
  candidates,
  serverRecordUnderDerivedId,
})

/** `record` with nothing found: no candidate, and nothing under its derived id. */
const unmatched = (record: IncomingRecord.Type): Type =>
  make({ record, candidates: [], serverRecordUnderDerivedId: Option.none() })

/** The server records among `candidates` found by identifier: each carries an identifier of the record. */
const foundByIdentifier = (
  candidates: readonly ResourceMatch.Candidate[]
): readonly FhirResourceWithId[] =>
  candidates.filter(({ by }) => by === 'identifier').map(({ resource }) => resource)

/**
 * The server records that are the record, its server copies: the candidates
 * found by identifier and the one under its derived id, each once by literal
 * reference.
 */
const serverCopiesOf = (matchedRecord: Type): readonly FhirResourceWithId[] =>
  dedupeInOrderBy(
    [
      ...foundByIdentifier(matchedRecord.candidates),
      ...Option.toArray(matchedRecord.serverRecordUnderDerivedId),
    ],
    literalReferenceOf
  )

/**
 * The look-alikes a suggestion counts: the server records found by name
 * graded so they may not need more review
 * (`MatchGrade.mayNotNeedAdditionalReview`), best grade first. A `possible`
 * match is not one.
 */
const probableLookAlikesOf = (matchedRecord: Type): readonly FhirResourceWithId[] =>
  matchedRecord.candidates
    .filter(({ by, grade }) => by === 'name' && MatchGrade.mayNotNeedAdditionalReview(grade))
    .map(({ resource }) => resource)

/**
 * `matchedRecord` with the id its record is written under if it is saved as
 * new. That is its provisional id (`IncomingRecord.provisionalIdOf`). When a
 * server record sits under the provisional id (`serverRecordUnderDerivedId`),
 * it is an id drawn from `mintId` instead.
 *
 * @param mintId - Draws one id each time it is called; `randomResourceId`
 *   outside tests
 */
const withIdIfSavedAsNew = (
  mintId: () => string,
  { record, candidates, serverRecordUnderDerivedId }: Type
): WithIdIfSavedAsNew => ({
  record,
  candidates,
  serverRecordUnderDerivedId,
  idIfSavedAsNew: Option.match(serverRecordUnderDerivedId, {
    onNone: () => IncomingRecord.provisionalIdOf(record).id,
    onSome: () => mintId(),
  }),
})

export {
  foundByIdentifier,
  make,
  probableLookAlikesOf,
  serverCopiesOf,
  unmatched,
  withIdIfSavedAsNew,
}
export type { Type, WithIdIfSavedAsNew }
