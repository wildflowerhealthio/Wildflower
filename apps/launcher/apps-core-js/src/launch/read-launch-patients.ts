/**
 * The patients an app can be opened for: the signed-in server's first
 * patients, as its `Patient` search lists them.
 */

import { matchesIn } from '@wildflowerhealthio/fhir-r4/clients'
import { PatientMinimal } from '@wildflowerhealthio/fhir-r4/patient-minimal'
import { Array, Effect, Schema } from 'effect'

import { PatientsHttpApiClient } from '../clients/index.ts'

/** How many patients a launch is offered: the first page of the server's, and no more. */
const LAUNCH_PATIENTS_PAGE_SIZE = 50

const decodePatient = Schema.decodeUnknownEither(PatientMinimal.Schema)

/**
 * The server's first {@link LAUNCH_PATIENTS_PAGE_SIZE} patients, by family
 * name: every patient the session's token may read. A match that doesn't
 * read as a patient (one with no `id`, which no launch could name) is left
 * out and logged, the others kept. Fails when the search does, or when a
 * match carries no resource.
 */
const readLaunchPatients = Effect.gen(function* () {
  const client = yield* PatientsHttpApiClient
  const searchset = yield* client.patients.SearchPatients({
    urlParams: { _sort: 'family', _count: LAUNCH_PATIENTS_PAGE_SIZE },
  })
  const matches = yield* matchesIn('Patient', searchset)
  const [unreadable, patients] = Array.partitionMap(matches, (match) => decodePatient(match))
  if (Array.isNonEmptyReadonlyArray(unreadable)) {
    yield* Effect.logWarning(
      `${unreadable.length} of the ${matches.length} patients the server listed didn’t read as patients, and are left out`
    )
  }
  return patients
})

export { LAUNCH_PATIENTS_PAGE_SIZE, readLaunchPatients }
