import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LAUNCH_PATIENTS_PAGE_SIZE } from '@wildflowerhealthio/apps-core-js'
import { PatientRadioGroup, patientOptionLineOf } from '@wildflowerhealthio/patients-react'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import type { JSX } from 'react'

import {
  type PickableLaunchPatient,
  usePickedLaunchPatient,
} from '../../../launch-patient/picked-launch-patient.ts'
import { useRunAuthed } from '../../../router-context.ts'
import { launchPatientsQueryOptions } from './-launch-patient.ts'
import styles from './-launch-patient-picker.module.css'

/**
 * What Home says when the server's patients can't be read: launches still
 * go out for the patient picked, or for none.
 */
const patientsUnreadMessageOf = (pickedPatient: Option.Option<PickableLaunchPatient>): string =>
  `Couldn’t read the patients on your server. Apps still open ${pickedPatient.pipe(
    Option.map((patient) => `for ${patientOptionLineOf(patient)}`),
    Option.getOrElse(() => 'with no patient')
  )}.`

/** What Home says of the patients its server listed that it can't offer: unread, or with no id a launch can send. */
const patientsUnlistedMessageOf = (unlistedCount: number): string =>
  unlistedCount === 1
    ? '1 patient on your server can’t be listed here.'
    : `${unlistedCount} patients on your server can’t be listed here.`

/**
 * Who apps are opened for, on Home: the choice of the signed-in server's
 * pick (`usePickedLaunchPatient`), "No patient", which a tab starts with,
 * or one of the server's first patients, a full page of which is said to
 * be only the first, and any that couldn't be read, or whose id a launch
 * can't send, counted beneath the list. While the patients are being read,
 * or can't be, it says so above the choice, which still offers "No patient"
 * and the patient already picked.
 */
const LaunchPatientPicker = (): JSX.Element => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const { fhirBaseUrl, pickedPatient, pick } = usePickedLaunchPatient()
  const serverPatients = useQuery(launchPatientsQueryOptions(runAuthed, queryClient, fhirBaseUrl))

  // The picked patient stays a choice whatever the server's patients read as.
  const patients = Array.dedupeWith(
    [...(serverPatients.data?.patients ?? []), ...Option.toArray(pickedPatient)],
    (patient, other) => patient.id === other.id
  )
  const unlistedCount = serverPatients.data?.unlistedCount ?? 0
  const entriesRead = (serverPatients.data?.patients.length ?? 0) + unlistedCount
  return (
    <div className={styles['launch-patient-picker']}>
      {serverPatients.isPending ? (
        <p className="text-body-3" role="status">
          Reading the patients on your server…
        </p>
      ) : null}
      {/* A failed refresh of patients already read leaves the list as it was. */}
      {serverPatients.isError && serverPatients.data === undefined ? (
        <>
          <ErrorBanner error={patientsUnreadMessageOf(pickedPatient)} />
          <button
            type="button"
            className="button-3 outline"
            onClick={() => {
              void serverPatients.refetch()
            }}
          >
            Read the patients again
          </button>
        </>
      ) : null}
      {serverPatients.isSuccess && entriesRead === 0 && Option.isNone(pickedPatient) ? (
        <p className="text-body-3">
          No patients are on your server yet, so apps open with no patient.
        </p>
      ) : (
        <PatientRadioGroup
          className={styles['launch-patient-picker__choice']}
          legend="Open apps for"
          patients={patients}
          value={Option.getOrNull(Option.map(pickedPatient, ({ id }) => id))}
          onChange={(patientId) => {
            pick(Array.findFirst(patients, ({ id }) => id === patientId))
          }}
          onChooseNoPatient={() => {
            pick(Option.none())
          }}
        />
      )}
      {unlistedCount > 0 ? (
        <p className="text-body-3">{patientsUnlistedMessageOf(unlistedCount)}</p>
      ) : null}
      {entriesRead >= LAUNCH_PATIENTS_PAGE_SIZE ? (
        <p className="text-body-3">
          Only the first {LAUNCH_PATIENTS_PAGE_SIZE} patients on your server are listed.
        </p>
      ) : null}
    </div>
  )
}

export { LaunchPatientPicker }
