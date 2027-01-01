/**
 * The patients an app can be opened for: the signed-in server's first
 * patients, as its `Patient` search lists them.
 */

import { PatientMinimal } from '@wildflowerhealthio/fhir-r4/patient-minimal'
import { Effect, Schema } from 'effect'

import { PatientsHttpApiClient } from '../clients/index.ts'

type SearchPatients = (typeof PatientsHttpApiClient.Service)['patients']['SearchPatients']

/** How many patients a launch is offered: the first page of the server's, and no more. */
const LAUNCH_PATIENTS_PAGE_SIZE = 50

const isPatient = Schema.is(PatientMinimal.Schema)

/**
 * The server's first {@link LAUNCH_PATIENTS_PAGE_SIZE} patients, in its
 * order: every patient the session's token may read. Fails when the search
 * does.
 */
const readLaunchPatients: Effect.Effect<
  readonly PatientMinimal.Type[],
  Effect.Effect.Error<ReturnType<SearchPatients>>,
  PatientsHttpApiClient
> = Effect.gen(function* () {
  const client = yield* PatientsHttpApiClient
  const { entry } = yield* client.patients.SearchPatients({
    urlParams: { _count: LAUNCH_PATIENTS_PAGE_SIZE },
  })
  return entry.map(({ resource }) => resource).filter(isPatient)
})

export { LAUNCH_PATIENTS_PAGE_SIZE, readLaunchPatients }
