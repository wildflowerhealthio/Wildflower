import { HttpClient, HttpClientRequest, HttpClientResponse } from '@effect/platform'
import type { HttpClientError } from '@effect/platform'
import {
  LoosePatientSearchset,
  PatientMinimal,
  displayName,
} from '@wildflowerhealthio/fhir-r4/patient-minimal'
import type { PatientOption } from '@wildflowerhealthio/patients-react'
import { Effect } from 'effect'
import type { ParseResult } from 'effect'

/** How many patients one search lists: enough to pick from, few enough to read. */
const PATIENT_SEARCH_PAGE_SIZE = 20

/**
 * The option a card shows `patient` as: its display name, else its id, and
 * its birth date when the record has one.
 */
const patientOptionOf = (patient: PatientMinimal.Type): PatientOption => ({
  id: patient.id,
  displayName: displayName(patient.name) ?? patient.id,
  ...(patient.birthDate === null ? {} : { birthDate: patient.birthDate }),
})

/**
 * The server's patients whose name matches `name` (FHIR `GET /Patient?name=`),
 * as patient-picker options, on whatever session the `HttpClient` carries. An
 * empty `name` lists the server's first patients. The search reads every
 * patient the session's token may read, not only those the request names.
 */
const searchPatientsByName = (
  name: string
): Effect.Effect<
  readonly PatientOption[],
  HttpClientError.HttpClientError | ParseResult.ParseError,
  HttpClient.HttpClient
> => {
  const trimmedName = name.trim()
  const pageSize = { _count: String(PATIENT_SEARCH_PAGE_SIZE) }
  const request = HttpClientRequest.get('/Patient').pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.setUrlParams(
      trimmedName === '' ? pageSize : { ...pageSize, name: trimmedName }
    )
  )
  return Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClient.filterStatusOk(client).execute(request)
  ).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(LoosePatientSearchset.Schema)),
    Effect.map(({ patients }) => patients.map(patientOptionOf)),
    Effect.scoped
  )
}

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

export { readPatientById, searchPatientsByName }
