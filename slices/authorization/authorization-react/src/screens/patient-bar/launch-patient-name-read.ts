import { Data } from 'effect'

/**
 * How far the card's composer has read the name of the patient a consent's
 * launch names (`launchBoundPatient`): still reading, read, or unreadable
 * (the read failed).
 */
type LaunchPatientNameRead = Data.TaggedEnum<{
  readonly Reading: object
  readonly Read: { readonly displayName: string }
  readonly Unreadable: object
}>
const LaunchPatientNameRead = Data.taggedEnum<LaunchPatientNameRead>()

/**
 * What the card calls the launch's patient `patientId` in its words: their
 * name once read, else their id.
 */
const launchPatientNameOf = (patientId: string, nameRead: LaunchPatientNameRead): string =>
  LaunchPatientNameRead.$match(nameRead, {
    Reading: () => patientId,
    Read: ({ displayName }) => displayName,
    Unreadable: () => patientId,
  })

export { LaunchPatientNameRead, launchPatientNameOf }
