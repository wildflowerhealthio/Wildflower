/**
 * The FHIR server's `Patient` search as the launcher calls it to list the
 * patients an app can be opened for: `GET /Patient?_sort=family&_count=…`.
 * The server's FHIR base is its origin's root, so the path is root-relative.
 *
 * Namespace module (`import { Patients } from '@wildflowerhealthio/apps-core-js/http-api-definition'`).
 *
 * `fhir-r4`'s typed `Patient` search is not used: it declares no `_sort`,
 * and it decodes the whole searchset through the full `Patient` schema, so
 * one stored patient that schema doesn't read, or an `outcome` entry, fails
 * the search for every patient. Here the answer is `fhir-r4`'s `Bundle`
 * with its entries' resources not yet decoded, as `searchInBatch` reads a
 * searchset, so each patient is decoded on its own.
 */

import { HttpApiEndpoint, HttpApiGroup } from '@effect/platform'
import { Bundle } from '@wildflowerhealthio/fhir-r4/data-types'
import { Schema } from 'effect'

/** `SearchPatients`: `GET /Patient?_sort=family&_count=…`, the server's first patients by family name. */
const httpApiGroup = HttpApiGroup.make('patients', { topLevel: false }).add(
  HttpApiEndpoint.get('SearchPatients', '/Patient')
    .setUrlParams(
      Schema.Struct({ _sort: Schema.Literal('family'), _count: Schema.NumberFromString })
    )
    .addSuccess(Bundle.Schema(Schema.Unknown))
)

export { httpApiGroup }
