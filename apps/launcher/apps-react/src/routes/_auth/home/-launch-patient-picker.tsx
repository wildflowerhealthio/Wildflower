import { useQuery } from '@tanstack/react-query'
import { LAUNCH_PATIENTS_PAGE_SIZE, signedInFhirBaseUrl } from '@wildflowerhealthio/apps-core-js'
import {
  PatientRadioGroup,
  patientOptionLineOf,
  type PatientOption,
} from '@wildflowerhealthio/patients-react'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import { type JSX, useState } from 'react'

import { useRunAuthed } from '../../../router-context.ts'
import {
  keepPickedLaunchPatientAt,
  launchPatientsQueryOptions,
  pickedLaunchPatientAt,
} from './-launch-patient.ts'
import styles from './-launch-patient-picker.module.css'

/**
 * What Home says when the server's patients can't be read: launches still
 * go out for the patient picked, or for none.
 */
const patientsUnreadMessageOf = (pickedPatient: Option.Option<PatientOption>): string =>
  `Couldn’t read the patients on your server. Apps still open ${pickedPatient.pipe(
    Option.map((patient) => `for ${patientOptionLineOf(patient)}`),
    Option.getOrElse(() => 'with no patient')
  )}.`

/**
 * The choice of who apps are opened for on the server at `fhirBaseUrl`:
 * "No patient", which a tab starts with, or one of the server's first
 * patients, a full page of which is said to be only the first. While the
 * patients are being read, or can't be, it says so above the choice, which
 * still offers "No patient" and the patient already picked.
 */
const LaunchPatientChoice = ({ fhirBaseUrl }: { readonly fhirBaseUrl: string }): JSX.Element => {
  const runAuthed = useRunAuthed()
  const [pickedPatient, setPickedPatient] = useState(() => pickedLaunchPatientAt(fhirBaseUrl))
  const serverPatients = useQuery(launchPatientsQueryOptions(runAuthed, fhirBaseUrl))

  const pick = (patient: Option.Option<PatientOption>): void => {
    keepPickedLaunchPatientAt(fhirBaseUrl, patient)
    setPickedPatient(patient)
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
      {(serverPatients.data?.length ?? 0) >= LAUNCH_PATIENTS_PAGE_SIZE ? (
        <p className="text-body-3">
          Only the first {LAUNCH_PATIENTS_PAGE_SIZE} patients on your server are listed.
        </p>
      ) : null}
      {serverPatients.isSuccess && !Array.isNonEmptyReadonlyArray(patients) ? (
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
    </div>
  )
}

/**
 * Who apps are opened for, on Home: {@link LaunchPatientChoice} for the
 * server the page is signed in to, once its FHIR base is read. The pick is
 * kept for the tab and that server, and goes out with each launch.
 */
const LaunchPatientPicker = (): JSX.Element | null => {
  const runAuthed = useRunAuthed()
  // Read afresh at each mount and never kept: a page outlives its sign-ins.
  const { data: fhirBaseUrl } = useQuery({
    queryKey: ['signed-in-fhir-base'],
    queryFn: () => runAuthed(signedInFhirBaseUrl),
    gcTime: 0,
  })
  return fhirBaseUrl === undefined ? null : (
    <LaunchPatientChoice key={fhirBaseUrl} fhirBaseUrl={fhirBaseUrl} />
  )
}

export { LaunchPatientPicker }
