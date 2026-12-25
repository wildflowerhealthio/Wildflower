/**
 * Running a SMART app on a FHIR server in its own process: the
 * `SmartRuntime` a demo, an empty server, a dev entry or a test hands the app
 * in place of the one a sign-in makes, over `fhir-r4-in-process-server`.
 *
 * @remarks
 * An entry of its own, so an app that never opens one does not bundle the
 * server.
 *
 * @packageDocumentation
 */
export {
  emptyServerSmartRuntime,
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from './in-process-smart-runtime.ts'
export { inProcessTransport } from './in-process-transport.ts'
