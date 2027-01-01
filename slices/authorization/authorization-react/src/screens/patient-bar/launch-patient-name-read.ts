import type { PatientOption } from '@wildflowerhealthio/patients-react'
import { Data } from 'effect'

/**
 * How far the card's composer has read the name of the patient a consent's
 * launch names (`launchBoundPatient`): still reading, read, with the patient
 * as the read gave them, or unreadable (the read failed).
 */
type LaunchPatientNameRead = Data.TaggedEnum<{
  readonly Reading: object
  readonly Read: { readonly patient: PatientOption }
  readonly Unreadable: object
}>
const LaunchPatientNameRead = Data.taggedEnum<LaunchPatientNameRead>()

/**
 * The launch's patient `patientId` as the card lists them: as read, and
 * until then, or when they can't be, under their id.
 */
const launchPatientOptionOf = (
  patientId: string,
  nameRead: LaunchPatientNameRead
): PatientOption => {
  const underTheirId: PatientOption = { id: patientId, displayName: patientId }
  return LaunchPatientNameRead.$match(nameRead, {
    Reading: () => underTheirId,
    Read: ({ patient }) => patient,
    Unreadable: () => underTheirId,
  })
}

export { LaunchPatientNameRead, launchPatientOptionOf }
