/**
 * Match: what the server holds of an import's records and of the references
 * that point outside it, as matched records.
 *
 * @packageDocumentation
 */
export * as ExistingRecord from './existing-record.ts'
export * as MatchedExternalReference from './matched-external-reference.ts'
export * as MatchedRecord from './matched-record.ts'
export * as MatchedRecords from './matched-records.ts'
export type { MatchFailure } from './ask-server.ts'
export { matchAgainstServer, type Matcher, noServer } from './matcher.ts'
export { thatThrowsIfAnswersDifferFromInput } from './that-throws-if-answers-differ-from-input.ts'
