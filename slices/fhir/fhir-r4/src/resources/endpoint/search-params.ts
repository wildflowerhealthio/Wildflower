import { Schema } from 'effect'

import { StatusSchema } from './endpoint.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `Endpoint` search parameters the typed client can express — paging
 * plus five filters, a subset of FHIR R4 § Endpoint.search.
 *
 * @remarks
 * `status` is narrowed to the `Endpoint.status` value set. `_id`,
 * `identifier` and `connection-type` are FHIR `token` parameters (a bare
 * value or the `system|value` form) and `name` a `string` parameter matched
 * against the start of the endpoint's name; each passes through as written,
 * so `a,b` matches either, and a literal value goes through
 * `TokenSearchParam` or `StringSearchParam.escape` first. The narrowings are
 * catalogued in `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  status: Schema.optional(StatusSchema),
  'connection-type': Schema.optional(Schema.String),
})

/** Decoded {@link SearchParams} — one `Endpoint` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
