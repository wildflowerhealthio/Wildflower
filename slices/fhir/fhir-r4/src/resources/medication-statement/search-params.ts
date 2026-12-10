import { Schema } from 'effect'

import * as DateSearchParam from '../search/date-search-param.ts'
import { StatusSchema } from './medication-statement.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `MedicationStatement` search parameters the typed client can express —
 * paging plus ten filters, a subset of FHIR R4 § MedicationStatement.search.
 *
 * @remarks
 * `status` is narrowed to the `MedicationStatement` value set; `effective` is
 * a {@link DateSearchParam.Schema}, matched by the server against
 * `effective[x]`. `identifier`, `category`, `code`, `medication`, `subject`,
 * `patient` and `source` pass through as written, so several comma-joined
 * values match any of them. The narrowings are catalogued in
 * `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  status: Schema.optional(StatusSchema),
  category: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
  medication: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.String),
  patient: Schema.optional(Schema.String),
  effective: Schema.optional(DateSearchParam.Schema),
  source: Schema.optional(Schema.String),
})

/** Decoded {@link SearchParams} — one `MedicationStatement` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
