import { HttpClient, HttpClientRequest, HttpClientResponse } from '@effect/platform'
import type { HttpClientError } from '@effect/platform'
import { LoosePatientSearchset, PatientMinimal } from '@wildflowerhealthio/fhir-r4/patient-minimal'
import { patientOptionOf, type PatientOption } from '@wildflowerhealthio/patients-react'
import { Effect } from 'effect'
import type { ParseResult } from 'effect'

/** How many patients one search lists: enough to pick from, few enough to read. */
const PATIENT_SEARCH_PAGE_SIZE = 20

/**
 * The patients a FHIR `GET /Patient` search with `searchParams` finds, as
 * patient-picker options, on whatever session the `HttpClient` carries.
 */
const searchPatients = (
  searchParams: Readonly<Record<string, string>>
): Effect.Effect<
  readonly PatientOption[],
  HttpClientError.HttpClientError | ParseResult.ParseError,
  HttpClient.HttpClient
> =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClient.filterStatusOk(client).execute(
      HttpClientRequest.get('/Patient').pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setUrlParams(searchParams)
      )
    )
  ).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(LoosePatientSearchset.Schema)),
    Effect.map(({ patients }) => patients.map(patientOptionOf)),
    Effect.scoped
  )

/**
 * The server's patients whose name matches `name` (FHIR `GET /Patient?name=`).
 * An empty `name` lists the server's first patients, by family name. The
 * search reads every patient the session's token may read, not only those
 * the request names.
 */
const searchPatientsByName = (name: string): ReturnType<typeof searchPatients> => {
  const trimmedName = name.trim()
  // By family name, as the launcher's Home lists them, so the two lists agree.
  const firstPage = { _count: String(PATIENT_SEARCH_PAGE_SIZE), _sort: 'family' }
  return searchPatients(trimmedName === '' ? firstPage : { ...firstPage, name: trimmedName })
}

/**
 * The patients with the ids `patientIds` (FHIR `GET /Patient?_id=a,b,c`), in
 * one search: those of them the session's token may read.
 */
const searchPatientsByIds = (patientIds: readonly string[]): ReturnType<typeof searchPatients> =>
  searchPatients({ _id: patientIds.join(','), _count: String(patientIds.length) })

/**
 * The patient `patientId` (FHIR `GET /Patient/{id}`), as a patient-picker
 * option, on whatever session the `HttpClient` carries.
 */
const readPatientById = (
  patientId: string
): Effect.Effect<
  PatientOption,
  HttpClientError.HttpClientError | ParseResult.ParseError,
  HttpClient.HttpClient
> =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClient.filterStatusOk(client).execute(
      HttpClientRequest.get(`/Patient/${encodeURIComponent(patientId)}`).pipe(
        HttpClientRequest.acceptJson
      )
    )
  ).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(PatientMinimal.Schema)),
    Effect.map(patientOptionOf),
    Effect.scoped
  )

export { readPatientById, searchPatientsByIds, searchPatientsByName }
