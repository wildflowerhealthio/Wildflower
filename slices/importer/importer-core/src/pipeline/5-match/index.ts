/**
 * Match: what the store holds for an import's records and the references
 * that point outside it.
 *
 * @packageDocumentation
 */
export * as ExistingRecord from './existing-record.ts'
export * as MatchedExternalReference from './matched-external-reference.ts'
export * as MatchedRecord from './matched-record.ts'
export * as MatchedRecords from './matched-records.ts'
export * as StoredMatch from './stored-match.ts'
export {
  type FindStoredMatch,
  findStoredMatch,
  noStore,
  type StoredMatchFailure,
} from './find-stored-match.ts'
