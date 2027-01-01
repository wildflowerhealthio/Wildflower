/**
 * The FHIR server's `Patient` search as the launcher calls it to list the
 * patients an app can be opened for: `GET /Patient?_sort=family&_count=…`.
 * The server's FHIR base is its origin's root, so the path is root-relative.
 *
 * Namespace module (`import { Patients } from '@wildflowerhealthio/apps-core-js/http-api-definition'`).
 *
 * An endpoint of the launcher's own, since every request of its goes
 * through an `HttpApi` client over the session's transport, and `fhir-r4`'s
 * typed `Patient` search declares no `_sort` and fails the whole searchset
 * over one patient its strict schema refuses. The answer is read with
 * `fhir-r4`'s `LoosePatientSearchset`, each patient on its own.
 */

import { HttpApiEndpoint, HttpApiGroup } from '@effect/platform'
import { LoosePatientSearchset } from '@wildflowerhealthio/fhir-r4/patient-minimal'
import { Schema } from 'effect'

/** `SearchPatients`: `GET /Patient?_sort=family&_count=…`, the server's first patients by family name. */
const httpApiGroup = HttpApiGroup.make('patients', { topLevel: false }).add(
  HttpApiEndpoint.get('SearchPatients', '/Patient')
    .setUrlParams(
      Schema.Struct({ _sort: Schema.Literal('family'), _count: Schema.NumberFromString })
    )
    .addSuccess(LoosePatientSearchset.Schema)
)

export { httpApiGroup }
