import type { WithoutId } from '@wildflowerhealthio/fhir-r4/data-types'
import { Patient } from '@wildflowerhealthio/fhir-r4/resources'
import type { HttpResponseKind } from '@wildflowerhealthio/http-extraction-fundamentals'
import { Effect, Schema } from 'effect'

import { fieldsNotReadInEach } from '../fhir-server-decode-diagnostics.ts'
import * as FhirServerResponseKind from '../fhir-server-response-kind.ts'
import * as FhirServerUrlMatches from '../fhir-server-url-matches.ts'

const decode = Schema.decode(Schema.parseJson(Patient.Schema))

/**
 * A FHIR R4 `Patient` read, `…/Patient/<id>`: the one Patient, keyless when
 * the server sent it with no id.
 */
const PatientResponseKind: HttpResponseKind.HttpResponseKind<
  WithoutId<typeof Patient.Schema.Type>
> = FhirServerResponseKind.make({
  name: 'PatientResponseKind',
  url: FhirServerUrlMatches.patient,
  readRecords: (body) => Effect.map(decode(body), (patient) => [patient]),
  bodyQuestions: [fieldsNotReadInEach('Patient', Patient.Schema)],
})

export { PatientResponseKind }
