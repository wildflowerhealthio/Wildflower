/** The server's patients Home offers to open apps for. */

import {
  type DefaultOptions,
  type QueryClient,
  queryOptions,
  type UseQueryOptions,
} from '@tanstack/react-query'
import { readLaunchPatients } from '@wildflowerhealthio/apps-core-js'
import { patientOptionOf } from '@wildflowerhealthio/patients-react'
import { Array, Effect } from 'effect'

import {
  type PickableLaunchPatient,
  pickableLaunchPatientOf,
} from '../../../launch-patient/picked-launch-patient.ts'
import type { RunAuthed } from '../../../router-context.ts'

/** The server's patients as Home offers them, and how many it listed that aren't offered. */
interface LaunchPatientsRead {
  readonly patients: readonly PickableLaunchPatient[]
  /**
   * How many entries of the server's answer are not among `patients`: they
   * don't read as a patient, or name one by an id that isn't a FHIR id, which
   * a launch can't send.
   */
  readonly unlistedCount: number
}

/**
 * `defaultRetry`, the query client's own policy, held to one retry: a
 * failure it would try again is tried once more, and one it wouldn't (a
 * sign-in that is over, a missing scope) isn't tried again.
 */
const retriedOnceUnder =
  (defaultRetry: NonNullable<DefaultOptions['queries']>['retry']) =>
  (failureCount: number, error: Error): boolean =>
    failureCount < 1 &&
    (typeof defaultRetry === 'function'
      ? defaultRetry(failureCount, error)
      : defaultRetry !== false && defaultRetry !== 0)

/**
 * The patients a launch can be for (`readLaunchPatients`) on the server at
 * `fhirBaseUrl`, which `runAuthed` is signed in to, as options. A failed
 * read is tried once more, not three times, and only when `queryClient`'s
 * own policy would try it again: Home says what it can't read rather than
 * wait.
 */
const launchPatientsQueryOptions = (
  runAuthed: RunAuthed,
  queryClient: QueryClient,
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
        Effect.map(readLaunchPatients, ({ patients, droppedEntryCount }): LaunchPatientsRead => {
          const pickable = Array.filterMap(patients, (patient) =>
            pickableLaunchPatientOf(patientOptionOf(patient))
          )
          return {
            patients: pickable,
            unlistedCount: droppedEntryCount + patients.length - pickable.length,
          }
        })
      ),
    retry: retriedOnceUnder(queryClient.getDefaultOptions().queries?.retry),
  })

export { launchPatientsQueryOptions }
