import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type {
  AuthorizationRouterContext,
  PatientNameSearch,
  PatientOptionsState,
} from '@wildflowerhealthio/authorization-react'
import { useDebouncedCallback } from '@wildflowerhealthio/react-kitchen-sink'
import { useState } from 'react'

import { searchPatientsByName } from './patient-reads.ts'

/** How long the name search waits after the last keystroke before it asks the server. */
const PATIENT_SEARCH_DELAY_MS = 300

/** Options for {@link usePatientSearch}. */
interface UsePatientSearchOptions {
  /** The runner over the browser session (see `browserSessionRunner`). */
  readonly runAuthed: AuthorizationRouterContext.RunAuthed
  /** Whether the card shows its patient bar. Nothing is read otherwise. */
  readonly enabled: boolean
}

/** What a consent card's patient bar takes from its page. */
interface PatientSearch {
  readonly patients: PatientOptionsState
  readonly patientSearch: PatientNameSearch
}

/**
 * The patients a consent card offers, searched by name as the Owner types, on
 * the browser session: exactly those its token may read.
 */
const usePatientSearch = ({ runAuthed, enabled }: UsePatientSearchOptions): PatientSearch => {
  const [patientName, setPatientName] = useState('')
  const [searchedName, setSearchedName] = useState('')
  const searchName = useDebouncedCallback(setSearchedName, PATIENT_SEARCH_DELAY_MS)
  const patientsQuery = useQuery({
    queryKey: ['authorization-pages', 'patients', searchedName],
    queryFn: () => runAuthed(searchPatientsByName(searchedName)),
    enabled,
    // Keep the last matches on screen while the next search is in flight. A
    // cleared search shows no matches in place of the server's patients: a
    // card lists them all to be ticked, and waits for them.
    placeholderData: searchedName === '' ? undefined : keepPreviousData,
  })
  return {
    patients: {
      options: patientsQuery.data ?? [],
      loading: enabled && patientsQuery.isLoading,
      error: patientsQuery.error,
    },
    patientSearch: {
      name: patientName,
      onNameChange: (name) => {
        setPatientName(name)
        // A cleared search lists the server's patients at once: a card clears
        // it to show them all, and must not show the last matches meanwhile.
        if (name === '') {
          searchName.cancel()
          setSearchedName('')
        } else {
          searchName.call(name)
        }
      },
    },
  }
}

export { usePatientSearch }
export type { PatientSearch, UsePatientSearchOptions }
