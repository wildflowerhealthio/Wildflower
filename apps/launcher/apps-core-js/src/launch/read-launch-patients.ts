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
 * name: every patient the session's token may read. An entry of the
 * search's answer that doesn't read as a patient (one with no `id`, which
 * no launch could name) is left out and logged, the others kept. Fails when
 * the search does.
 */
const readLaunchPatients = Effect.gen(function* () {
  const client = yield* PatientsHttpApiClient
  const { patients, droppedEntryCount } = yield* client.patients.SearchPatients({
    urlParams: { _sort: 'family', _count: LAUNCH_PATIENTS_PAGE_SIZE },
  })
  if (droppedEntryCount > 0) {
    yield* Effect.logWarning(
      `${droppedEntryCount} entries of the server’s patient search didn’t read as patients, and are left out`
    )
  }
  return patients
})

export { LAUNCH_PATIENTS_PAGE_SIZE, readLaunchPatients }
