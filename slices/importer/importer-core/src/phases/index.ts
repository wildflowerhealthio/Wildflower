/**
 * The phases of an import: each a state machine that waits on something
 * outside the import. Planning waits on the files and the server's
 * searches, Review on a person, Writing on the server's write.
 *
 * @remarks
 * A page builds the reviewer's events (`ReviewPhase`) and names what
 * Planning's handlers run with (`PlanningEnvironment`). The rest of each
 * phase is reached through the import (`ImportState`, `handleSideEffect`).
 *
 * @packageDocumentation
 */
export type { Environment as PlanningEnvironment } from './planning-phase.ts'
export * as ReviewPhase from './review-phase.ts'
export { reviewOf, type Review } from './review.ts'
