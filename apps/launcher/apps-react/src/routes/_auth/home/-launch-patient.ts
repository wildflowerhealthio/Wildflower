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
import { patientOptionOf, type PatientOption } from '@wildflowerhealthio/patients-react'
import { Effect, Option, Schema } from 'effect'

import type { RunAuthed } from '../../../router-context.ts'

/**
 * The picked patient as the tab keeps it: the option Home shows it as, so
 * the pick can be shown before the server's patients are read, or when they
 * can't be. Its `id` is held to what the server takes in a launch's
 * reference: FHIR's grammar for an id, and not dots alone.
 */
const PickedLaunchPatientJson = Schema.parseJson(
  Schema.Struct({
    id: Schema.String.pipe(Schema.pattern(/^(?!\.+$)[A-Za-z0-9\-.]{1,64}$/)),
    displayName: Schema.String,
    birthDate: Schema.optionalWith(Schema.String, { exact: true }),
  })
)

/** Where the tab keeps the pick made for the server at a FHIR base. */
const pickedLaunchPatientKeyOf = (fhirBaseUrl: string): string =>
  `launcher-web.launch-patient:${fhirBaseUrl}`

/**
 * The patient picked in this tab for the server at `fhirBaseUrl`, or none:
 * "No patient", which is also what a tab starts with. Kept text that is no
 * pick reads as none.
 */
const pickedLaunchPatientAt = (fhirBaseUrl: string): Option.Option<PatientOption> =>
  Option.fromNullable(window.sessionStorage.getItem(pickedLaunchPatientKeyOf(fhirBaseUrl))).pipe(
    Option.flatMap(Schema.decodeOption(PickedLaunchPatientJson))
  )

/** Keeps `pick` as the tab's pick for the server at `fhirBaseUrl`: a patient, or none for "No patient". */
const keepPickedLaunchPatientAt = (
  fhirBaseUrl: string,
  pick: Option.Option<PatientOption>
): void => {
  const key = pickedLaunchPatientKeyOf(fhirBaseUrl)
  Option.match(pick, {
    onNone: () => {
      window.sessionStorage.removeItem(key)
    },
    onSome: (patient) => {
      window.sessionStorage.setItem(key, Schema.encodeSync(PickedLaunchPatientJson)(patient))
    },
  })
}

/** The tab's pick for the signed-in server ({@link pickedLaunchPatientAt}), as a launch reads it. */
const readPickedLaunchPatient: Effect.Effect<
  Option.Option<PatientOption>,
  never,
  SignedInFhirBase
> = Effect.map(signedInFhirBaseUrl, pickedLaunchPatientAt)

/** The server's patients as Home offers them, and how many it listed that couldn't be read. */
interface LaunchPatientsRead {
  readonly patients: readonly PatientOption[]
  /** How many entries of the server's answer did not read as a patient, so are not among `patients`. */
  readonly droppedEntryCount: number
}

/**
 * The patients a launch can be for (`readLaunchPatients`) on the server at
 * `fhirBaseUrl`, which `runAuthed` is signed in to, as options. A failed
 * read is tried once more, not three times: Home says what it can't read
 * rather than wait.
 */
const launchPatientsQueryOptions = (
  runAuthed: RunAuthed,
  fhirBaseUrl: string
): UseQueryOptions<
  LaunchPatientsRead,
  Error,
  LaunchPatientsRead,
  readonly ['launch-patients', string]
> =>
  queryOptions({
    queryKey: ['launch-patients', fhirBaseUrl] as const,
    queryFn: () =>
      runAuthed(
        Effect.map(readLaunchPatients, ({ patients, droppedEntryCount }): LaunchPatientsRead => ({
          patients: patients.map(patientOptionOf),
          droppedEntryCount,
        }))
      ),
    retry: 1,
  })

export {
  keepPickedLaunchPatientAt,
  launchPatientsQueryOptions,
  pickedLaunchPatientAt,
  readPickedLaunchPatient,
}
