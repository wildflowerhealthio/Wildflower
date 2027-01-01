import { Data } from 'effect'

/**
 * The patient a consent's launch names (`launchBoundPatient`), and how far
 * the card's composer has read their name: still reading, read, or
 * unreadable (the read failed).
 */
type LaunchPatientRead = Data.TaggedEnum<{
  readonly Reading: { readonly patientId: string }
  readonly Read: { readonly patientId: string; readonly displayName: string }
  readonly Unreadable: { readonly patientId: string }
}>
const LaunchPatientRead = Data.taggedEnum<LaunchPatientRead>()

/** What the card calls the launch's patient in its words: their name once read, else their id. */
const launchPatientNameOf: (read: LaunchPatientRead) => string = LaunchPatientRead.$match({
  Reading: ({ patientId }) => patientId,
  Read: ({ displayName }) => displayName,
  Unreadable: ({ patientId }) => patientId,
})

export { LaunchPatientRead, launchPatientNameOf }
