import { Schema } from 'effect'

import * as DateSearchParam from '../search/date-search-param.ts'
import { StatusSchema } from './immunization.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `Immunization` search parameters the typed client can express — paging
 * plus eight filters, a subset of FHIR R4 § Immunization.search.
 *
 * @remarks
 * `status` is narrowed to the `Immunization` value set; `date` is a
 * {@link DateSearchParam.Schema}, matched by the server against
 * `occurrence[x]`. `identifier`, `vaccine-code` and `target-disease` are
 * `token` parameters and `patient` a reference, each passed through as
 * written; `lot-number` is a `string` parameter, so a literal value goes
 * through `StringSearchParam.escape` first. The narrowings are catalogued in
 * `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  status: Schema.optional(StatusSchema),
  patient: Schema.optional(Schema.String),
  date: Schema.optional(DateSearchParam.Schema),
  'vaccine-code': Schema.optional(Schema.String),
  'target-disease': Schema.optional(Schema.String),
  'lot-number': Schema.optional(Schema.String),
})

/** Decoded {@link SearchParams} — one `Immunization` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
