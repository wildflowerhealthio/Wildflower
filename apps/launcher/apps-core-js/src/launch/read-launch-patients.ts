/**
 * The patients an app can be opened for: the signed-in server's first
 * patients, as its `Patient` search lists them.
 */

import { Effect } from 'effect'

import { PatientsHttpApiClient } from '../clients/index.ts'

/** How many patients a launch is offered: the first page of the server's, and no more. */
const LAUNCH_PATIENTS_PAGE_SIZE = 50

/**
 * The server's first {@link LAUNCH_PATIENTS_PAGE_SIZE} patients, by family
 * name: every patient the session's token may read, and how many entries of
 * the search's answer were dropped for not reading as a patient (one with
 * no `id`, which no launch could name, or with a `gender` that is no FHIR
 * code), the others kept. Fails when the search does.
 */
const readLaunchPatients = Effect.flatMap(PatientsHttpApiClient, (client) =>
  client.patients.SearchPatients({
    urlParams: { _sort: 'family', _count: LAUNCH_PATIENTS_PAGE_SIZE },
  })
)

export { LAUNCH_PATIENTS_PAGE_SIZE, readLaunchPatients }
