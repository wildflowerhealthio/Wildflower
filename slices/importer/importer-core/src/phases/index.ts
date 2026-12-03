/**
 * The machines of an import: each waits on something outside the import.
 * The Planning machine waits on the files and the server's searches, the
 * Review machine on a person, the Writing machine on the server's write.
 *
 * @remarks
 * A page builds the reviewer's events (`ReviewMachine`) and names what the
 * Planning machine's handlers run with (`PlanningEnvironment`). The rest of
 * each machine is reached through the import (`ImportState`,
 * `handleSideEffect`).
 *
 * @packageDocumentation
 */
export type { Environment as PlanningEnvironment } from './planning-machine.ts'
export * as ReviewMachine from './review-machine.ts'
export { reviewOf, type Review } from './review.ts'
