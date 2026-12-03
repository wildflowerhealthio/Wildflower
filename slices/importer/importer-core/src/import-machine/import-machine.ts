/**
 * The import's machine: every format's settings beside the phase the
 * import is at, changed only by events through one pure function. Beside
 * it: the handler of the side effects the events give, and the answer to
 * a side effect that failed or never ran.
 *
 * @packageDocumentation
 */
export { apply } from './apply.ts'
export { initial, Phase } from './import-state.ts'
export type { State, Transition } from './import-state.ts'
export { Event } from './import-event.ts'
export type { SideEffect } from './import-side-effect.ts'
export { failedAnswerTo, handleSideEffect } from './handle-side-effect.ts'
