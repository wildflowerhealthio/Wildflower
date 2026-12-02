/**
 * The state of an import: every format's settings beside the phase it is
 * at, changed only by events through one pure function. Beside it: the
 * handler of the side effects the events give, the answer to a side effect
 * that failed or never ran, and whether the batch under review was read
 * under the settings as set.
 *
 * @packageDocumentation
 */
export * as ImportState from './import-state.ts'
export * as ImportEvent from './import-event.ts'
export type * as ImportSideEffect from './import-side-effect.ts'
export { failedAnswerTo, handleSideEffect } from './handle-side-effect.ts'
export { SettingsStatus, settingsStatusOf } from './settings-status.ts'
