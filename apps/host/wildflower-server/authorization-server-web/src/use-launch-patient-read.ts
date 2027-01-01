import { HttpClientError } from '@effect/platform'
import { skipToken, useQuery } from '@tanstack/react-query'
import {
  LaunchPatientRead,
  type AuthorizationRouterContext,
} from '@wildflowerhealthio/authorization-react'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import { readPatientById } from './patient-reads.ts'

/** Options for {@link useLaunchPatientRead}. */
interface UseLaunchPatientReadOptions {
  /** The runner over the browser session (see `browserSessionRunner`). */
  readonly runAuthed: AuthorizationRouterContext.RunAuthed
  /** The patient the consent's launch names, or `null` when it names nobody. */
  readonly launchBoundPatient: string | null
  /** Whether the card names the patient. Nothing is read otherwise. */
  readonly enabled: boolean
}

/** How many times a name read that might yet succeed is sent again. */
const NAME_READ_RETRIES = 3

/**
 * Whether a failed name read is the server's refusal (a `4xx`, such as a
 * patient the session can't read): the same read would be refused again.
 */
const isRefusal = (error: unknown): boolean => {
  const failure = unwrapFiberFailure(error)
  return (
    failure instanceof HttpClientError.ResponseError &&
    failure.response.status >= 400 &&
    failure.response.status < 500
  )
}

/**
 * The patient a consent's launch names, with their name read on the browser
 * session as the consent card shows it; `None` when the launch names nobody.
 */
const useLaunchPatientRead = ({
  runAuthed,
  launchBoundPatient,
  enabled,
}: UseLaunchPatientReadOptions): Option.Option<LaunchPatientRead> => {
  const patientQuery = useQuery({
    queryKey: ['authorization-pages', 'patient', launchBoundPatient],
    queryFn:
      launchBoundPatient === null || !enabled
        ? skipToken
        : () => runAuthed(readPatientById(launchBoundPatient)),
    // A refused read won't be allowed on a retry; a dropped connection or a
    // server fault may pass. The card names the patient by id until their
    // name is read, or once it can't be.
    retry: (failureCount, error) => failureCount < NAME_READ_RETRIES && !isRefusal(error),
  })
  return Option.fromNullable(launchBoundPatient).pipe(
    Option.map((patientId) => {
      // A name once read stays, whatever a later read in the background does.
      if (patientQuery.data !== undefined) {
        return LaunchPatientRead.Read({ patientId, displayName: patientQuery.data.displayName })
      }
      if (patientQuery.isLoadingError) return LaunchPatientRead.Unreadable({ patientId })
      return LaunchPatientRead.Reading({ patientId })
    })
  )
}

export { useLaunchPatientRead }
export type { UseLaunchPatientReadOptions }
