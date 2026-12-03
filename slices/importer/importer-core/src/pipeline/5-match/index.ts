/**
 * Match: what the server holds of an import's records and of the references
 * that point outside it, as matched records.
 *
 * @packageDocumentation
 */
export * as ExistingRecord from '../../domain/matches/existing-record.ts'
export * as MatchedExternalReference from '../../domain/matches/matched-external-reference.ts'
export * as MatchedRecord from '../../domain/matches/matched-record.ts'
export * as MatchedRecords from '../../planning/plan-batch/match/matched-records.ts'
export type { MatchFailure } from '../../planning/plan-batch/match/ask-server.ts'
export {
  matchAgainstServer,
  type Matcher,
  noServer,
} from '../../planning/plan-batch/match/matcher.ts'
