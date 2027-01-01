import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PatientRadioGroup, type PatientOption } from '@wildflowerhealthio/patients-react'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import type { JSX } from 'react'

import { useRunAuthed } from '../../../router-context.ts'
import {
  keepPickedLaunchPatient,
  launchPatientsQueryOptions,
  PICKED_LAUNCH_PATIENT_QUERY_KEY,
  pickedLaunchPatientQueryOptions,
} from './-launch-patient.ts'
import styles from './-launch-patient-picker.module.css'

/**
 * Who apps are opened for: "No patient", which a tab starts with, or one of
 * the server's first patients (`LAUNCH_PATIENTS_PAGE_SIZE` of them). The
 * pick is kept for the tab and goes out with each launch. While the
 * patients are being read, or can't be, it says so above the choice, which
 * still offers "No patient" and the patient already picked.
 */
const LaunchPatientPicker = (): JSX.Element | null => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const { data: pickedPatient } = useQuery(pickedLaunchPatientQueryOptions(runAuthed))
  const serverPatients = useQuery(launchPatientsQueryOptions(runAuthed))
  // Nothing until the tab's pick is read: "No patient" must not show as
  // chosen while a patient is.
  if (pickedPatient === undefined) return null

  const pick = (patient: Option.Option<PatientOption>): void => {
    void runAuthed(keepPickedLaunchPatient(patient)).then(() => {
      queryClient.setQueryData(PICKED_LAUNCH_PATIENT_QUERY_KEY, patient)
    })
  }
  // The picked patient stays a choice whatever the server's patients read as.
  const patients = Array.dedupeWith(
    [...(serverPatients.data ?? []), ...Option.toArray(pickedPatient)],
    (patient, other) => patient.id === other.id
  )
  return (
    <div className={styles['launch-patient-picker']}>
      {serverPatients.isPending ? (
        <p className="text-body-3" role="status">
          Reading the patients on your server…
        </p>
      ) : null}
      {serverPatients.isError ? (
        <>
          <ErrorBanner error="Couldn’t read the patients on your server. Apps still open with no patient." />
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
      {serverPatients.isSuccess && !Array.isNonEmptyReadonlyArray(patients) ? (
        <p className="text-body-3">
          No patients are on your server yet, so apps open with no patient.
        </p>
      ) : (
        <PatientRadioGroup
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
    </div>
  )
}

export { LaunchPatientPicker }
