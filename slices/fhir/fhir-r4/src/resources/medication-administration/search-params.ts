import { Schema } from 'effect'

import * as DateSearchParam from '../search/date-search-param.ts'
import { StatusSchema } from './medication-administration.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `MedicationAdministration` search parameters the typed client can
 * express — paging plus nine filters, a subset of FHIR R4
 * § MedicationAdministration.search.
 *
 * @remarks
 * `status` is narrowed to the `MedicationAdministration` value set;
 * `effective-time` is a {@link DateSearchParam.Schema}, matched by the server
 * against `effective[x]`. `_id`, `identifier`, `code`, `medication`,
 * `subject`, `patient` and `request` pass through as written, so several
 * comma-joined values match any of them. The narrowings are catalogued in
 * `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  status: Schema.optional(StatusSchema),
  code: Schema.optional(Schema.String),
  medication: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.String),
  patient: Schema.optional(Schema.String),
  'effective-time': Schema.optional(DateSearchParam.Schema),
  request: Schema.optional(Schema.String),
})

/** Decoded {@link SearchParams} — one `MedicationAdministration` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
