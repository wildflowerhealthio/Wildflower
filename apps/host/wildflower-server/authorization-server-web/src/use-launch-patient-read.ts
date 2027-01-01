import { skipToken, useQuery } from '@tanstack/react-query'
import {
  LaunchPatientRead,
  type AuthorizationRouterContext,
} from '@wildflowerhealthio/authorization-react'
import { Option } from 'effect'

import { readPatientById } from './patient-reads.ts'

/** Options for {@link useLaunchPatientRead}. */
interface UseLaunchPatientReadOptions {
  /** The runner over the browser session (see `browserSessionRunner`). */
  readonly runAuthed: AuthorizationRouterContext.RunAuthed
  /** The patient the consent's launch names, or `null` when it names nobody. */
  readonly launchBoundPatient: string | null
}

/**
 * The patient a consent's launch names, with their name read on the browser
 * session as the consent card shows it; `None` when the launch names nobody.
 */
const useLaunchPatientRead = ({
  runAuthed,
  launchBoundPatient,
}: UseLaunchPatientReadOptions): Option.Option<LaunchPatientRead> => {
  const patientQuery = useQuery({
    queryKey: ['authorization-pages', 'patient', launchBoundPatient],
    queryFn:
      launchBoundPatient === null
        ? skipToken
        : () => runAuthed(readPatientById(launchBoundPatient)),
    // A patient the session can't read won't become readable on a retry; the
    // card names them by id until their name is read, or once it can't be.
    retry: false,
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
