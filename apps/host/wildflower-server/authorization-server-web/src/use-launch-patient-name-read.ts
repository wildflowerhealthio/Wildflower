import { HttpClientError } from '@effect/platform'
import { skipToken, useQuery } from '@tanstack/react-query'
import {
  LaunchPatientNameRead,
  type AuthorizationRouterContext,
} from '@wildflowerhealthio/authorization-react'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import type { PatientOption } from '@wildflowerhealthio/patients-react'

import { readPatientById } from './patient-reads.ts'

/** Options for {@link useLaunchPatientNameRead}. */
interface UseLaunchPatientNameReadOptions {
  /** The runner over the browser session (see `browserSessionRunner`). */
  readonly runAuthed: AuthorizationRouterContext.RunAuthed
  /** The patient the consent's launch names, or `null` when it names nobody. */
  readonly launchBoundPatient: string | null
  /** Whether the card names the patient. Nothing is read otherwise. */
  readonly enabled: boolean
}

/** How many times a name read that might yet succeed is sent again. */
const NAME_READ_RETRIES = 3

/** The `4xx` answers that say to ask again: a timeout, and too many requests. */
const PASSING_REFUSAL_STATUSES: readonly number[] = [408, 429]

/**
 * Whether a failed name read might succeed if sent again: the request got no
 * answer, or the server answered with a fault of its own (a `5xx`) or one of
 * {@link PASSING_REFUSAL_STATUSES}. Any other answer would come back the
 * same: a refusal (such as a patient the session can't read), or a body that
 * isn't a patient.
 */
const mightYetSucceed = (error: unknown): boolean => {
  const failure = unwrapFiberFailure(error)
  if (failure instanceof HttpClientError.RequestError) return true
  return (
    failure instanceof HttpClientError.ResponseError &&
    (failure.response.status >= 500 || PASSING_REFUSAL_STATUSES.includes(failure.response.status))
  )
}

/** How far a patient read has got to their name. */
const nameReadOf = (patientQuery: {
  readonly data: PatientOption | undefined
  readonly isLoadingError: boolean
}): LaunchPatientNameRead => {
  // A name once read stays, whatever a later read in the background does.
  if (patientQuery.data !== undefined) {
    return LaunchPatientNameRead.Read({ patient: patientQuery.data })
  }
  if (patientQuery.isLoadingError) return LaunchPatientNameRead.Unreadable()
  return LaunchPatientNameRead.Reading()
}

/**
 * How far the name of the patient a consent's launch names has been read, on
 * the browser session, as the consent card shows it. Nothing is read, and
 * the card uses none of it, when the launch names nobody or the reader
 * can't allow the request (`enabled` is false).
 */
const useLaunchPatientNameRead = ({
  runAuthed,
  launchBoundPatient,
  enabled,
}: UseLaunchPatientNameReadOptions): LaunchPatientNameRead => {
  const patientQuery = useQuery({
    queryKey: ['authorization-pages', 'patient', launchBoundPatient],
    queryFn:
      launchBoundPatient === null || !enabled
        ? skipToken
        : () => runAuthed(readPatientById(launchBoundPatient)),
    // The card names the patient by id until their name is read, or once it
    // can't be.
    retry: (failureCount, error) => failureCount < NAME_READ_RETRIES && mightYetSucceed(error),
  })
  return nameReadOf(patientQuery)
}

export { mightYetSucceed, NAME_READ_RETRIES, useLaunchPatientNameRead }
export type { UseLaunchPatientNameReadOptions }
