/**
 * The FHIR server's `Patient` search as the launcher calls it to list the
 * patients an app can be opened for: `GET /Patient?_count=…`. The server's
 * FHIR base is its origin's root, so the path is root-relative.
 *
 * Namespace module (`import { Patients } from '@wildflowerhealthio/apps-core-js/http-api-definition'`).
 */

import { HttpApiEndpoint, HttpApiGroup } from '@effect/platform'
import { PatientMinimal } from '@wildflowerhealthio/fhir-r4/patient-minimal'
import { Schema } from 'effect'

/**
 * Any other resource a searchset carries beside its patients: an
 * `OperationOutcome` about the search, or a `Patient` with no `id`, which no
 * launch could name.
 */
const OtherSearchResourceSchema = Schema.Struct({ resourceType: Schema.String })

/** A searchset of patients, read only for its entries' resources. */
const PatientSearchsetSchema = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  entry: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        resource: Schema.Union(PatientMinimal.Schema, OtherSearchResourceSchema),
      })
    ),
    { default: () => [] }
  ),
})

/** `SearchPatients`: `GET /Patient?_count=…`, the server's first patients. */
const httpApiGroup = HttpApiGroup.make('patients', { topLevel: false }).add(
  HttpApiEndpoint.get('SearchPatients', '/Patient')
    .setUrlParams(Schema.Struct({ _count: Schema.NumberFromString }))
    .addSuccess(PatientSearchsetSchema)
)

export { httpApiGroup }
