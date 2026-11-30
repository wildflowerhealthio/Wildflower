/**
 * Match: what the store holds for an import's records and the references
 * that point outside it.
 *
 * @packageDocumentation
 */
export * as ExistingRecord from './existing-record.ts'
export * as StoredMatch from './stored-match.ts'
export {
  type FindStoredMatch,
  findStoredMatch,
  noStore,
  type StoredMatchFailure,
} from './find-stored-match.ts'
