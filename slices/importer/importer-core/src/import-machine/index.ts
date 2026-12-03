/**
 * The import's machine as a page holds it (`ImportMachine`): every
 * format's settings beside the phase the import is at, changed by events
 * through one pure function, which gives side effects;
 * `ImportMachine.handleSideEffect` runs each with its machine's handler,
 * and `ImportMachine.failedAnswerTo` answers one that failed or never ran.
 * Beside it, the status of the settings a page shows.
 *
 * @packageDocumentation
 */
export * as ImportMachine from './import-machine.ts'
export { ReadAgainFailure, SettingsStatus, settingsStatusOf } from './settings-status.ts'
