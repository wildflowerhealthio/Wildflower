/**
 * Whom a consent card's approval is for: the patient bar both consent cards
 * show, the line that stands in for it when a launch names the patient, and
 * the draft's side of it.
 */

export { approvalTakesPatient } from './approval-takes-patient.ts'
export { grantsLaunchPatient } from './grants-launch-patient.ts'
export { hasPatientContextScope } from './has-patient-context-scope.ts'
export { LaunchPatient } from './launch-patient.tsx'
export { LaunchPatientNameRead, launchPatientOptionOf } from './launch-patient-name-read.ts'
export { PatientBar, type PatientNameSearch, type PatientOptionsState } from './patient-bar.tsx'
export { useDraftPatient } from './use-draft-patient.ts'
