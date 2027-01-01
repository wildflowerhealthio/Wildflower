/**
 * The patient apps are opened for: the pick made on Home, kept for the
 * browser tab and the signed-in server, and the server's patients it is
 * made from. The pick is the tab's alone, never part of the home screen the
 * server stores.
 */

import { queryOptions, type UseQueryOptions } from '@tanstack/react-query'
import {
  readLaunchPatients,
  type SignedInFhirBase,
  signedInFhirBaseUrl,
} from '@wildflowerhealthio/apps-core-js'
import { displayName, type PatientMinimal } from '@wildflowerhealthio/fhir-r4/patient-minimal'
import type { PatientOption } from '@wildflowerhealthio/patients-react'
import { Effect, Option, Schema } from 'effect'

import type { RunAuthed } from '../../../router-context.ts'

/**
 * The picked patient as the tab keeps it: the option Home shows it as, so
 * the pick can be shown before the server's patients are read, or when they
 * can't be.
 */
const PickedLaunchPatientJson = Schema.parseJson(
  Schema.Struct({
    id: Schema.NonEmptyString,
    displayName: Schema.String,
    birthDate: Schema.optionalWith(Schema.String, { exact: true }),
  })
)

/** Where the tab keeps the pick made for the server at a FHIR base. */
const pickedLaunchPatientKeyOf = (fhirBaseUrl: string): string =>
  `launcher-web.launch-patient:${fhirBaseUrl}`

/**
 * The patient picked in this tab for the signed-in server, or none: "No
 * patient", which is also what a tab starts with. Kept text that is no pick
 * reads as none.
 */
const readPickedLaunchPatient: Effect.Effect<
  Option.Option<PatientOption>,
  never,
  SignedInFhirBase
> = Effect.map(signedInFhirBaseUrl, (fhirBaseUrl) =>
  Option.fromNullable(window.sessionStorage.getItem(pickedLaunchPatientKeyOf(fhirBaseUrl))).pipe(
    Option.flatMap(Schema.decodeOption(PickedLaunchPatientJson))
  )
)

/** Keeps `pick` as the tab's pick for the signed-in server: a patient, or none for "No patient". */
const keepPickedLaunchPatient = (
  pick: Option.Option<PatientOption>
): Effect.Effect<void, never, SignedInFhirBase> =>
  Effect.map(signedInFhirBaseUrl, (fhirBaseUrl) => {
    const key = pickedLaunchPatientKeyOf(fhirBaseUrl)
    Option.match(pick, {
      onNone: () => {
        window.sessionStorage.removeItem(key)
      },
      onSome: (patient) => {
        window.sessionStorage.setItem(key, Schema.encodeSync(PickedLaunchPatientJson)(patient))
      },
    })
  })

/** The query key of the tab's pick, as Home shows it. */
const PICKED_LAUNCH_PATIENT_QUERY_KEY = ['picked-launch-patient'] as const

/**
 * The tab's pick ({@link readPickedLaunchPatient}) for Home to show. Only
 * this tab changes it, so it is read once; a launch reads the tab's storage
 * itself.
 */
const pickedLaunchPatientQueryOptions = (
  runAuthed: RunAuthed
): UseQueryOptions<
  Option.Option<PatientOption>,
  Error,
  Option.Option<PatientOption>,
  typeof PICKED_LAUNCH_PATIENT_QUERY_KEY
> =>
  queryOptions({
    queryKey: PICKED_LAUNCH_PATIENT_QUERY_KEY,
    queryFn: () => runAuthed(readPickedLaunchPatient),
    staleTime: Infinity,
  })

/**
 * The option Home shows `patient` as: its display name, else its id, and
 * its birth date when the record has one.
 */
const patientOptionOf = (patient: PatientMinimal.Type): PatientOption => ({
  id: patient.id,
  displayName: displayName(patient.name) ?? patient.id,
  ...(patient.birthDate === null ? {} : { birthDate: patient.birthDate }),
})

/**
 * The patients a launch can be for (`readLaunchPatients`), as options. A
 * failed read is tried once more, not three times: Home says what it can't
 * read rather than wait.
 */
const launchPatientsQueryOptions = (
  runAuthed: RunAuthed
): UseQueryOptions<
  readonly PatientOption[],
  Error,
  readonly PatientOption[],
  readonly ['launch-patients']
> =>
  queryOptions({
    queryKey: ['launch-patients'] as const,
    queryFn: () =>
      runAuthed(
        Effect.map(readLaunchPatients, (patients): readonly PatientOption[] =>
          patients.map(patientOptionOf)
        )
      ),
    retry: 1,
  })

export {
  keepPickedLaunchPatient,
  launchPatientsQueryOptions,
  PICKED_LAUNCH_PATIENT_QUERY_KEY,
  pickedLaunchPatientQueryOptions,
  readPickedLaunchPatient,
}
