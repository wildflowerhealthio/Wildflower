/**
 * Planning: a picked batch read as copies of records and planned against
 * what the server holds, and the machine that waits on the files and the
 * server's searches to do it.
 *
 * @packageDocumentation
 */
export type { PlacingFormat } from './read-files/place-decoded.ts'
export type { ReadRegistry } from './read-files/claim-picks.ts'
export { fileCopiesOf } from './read-files/file-copies-of.ts'
export { readPickedFiles } from './read-files/read-picked-files.ts'
export { groupPlacedResources } from './plan-batch/group-placed-resources.ts'
export * as MatchedRecords from './plan-batch/match/matched-records.ts'
export type { MatchFailure } from './plan-batch/match/ask-server.ts'
export { matchAgainstServer, type Matcher, noServer } from './plan-batch/match/matcher.ts'
export { suggestPlan } from './plan-batch/suggest-plan.ts'
export { planImport } from './plan-batch/plan-import.ts'
export * as PlanningMachine from './planning-machine.ts'
